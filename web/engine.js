// Shared by the browser and the Node.js prediction command. All scoring is local.
(function () {
  'use strict';
  const fields = {};
  const numeric = (key, label, unit, min, max, integer = false) => {
    fields[key] = {label, unit, min, max, integer};
  };
  const options = (key, label, choices) => { fields[key] = {label, choices}; };
  const yesNo = {'0':'Нет', '1':'Да'};
  numeric('age_at_enrollment','Возраст при поступлении','лет',1,120,true);
  options('gender','Пол',{Female:'Женский',Male:'Мужской','Non-binary':'Небинарный'});
  options('international','Иностранный студент',yesNo);
  options('first_generation','Первый в семье получает высшее образование',yesNo);
  options('scholarship','Получает стипендию',yesNo);
  options('program','Учебная программа',{'Arts & Humanities':'Искусство и гуманитарные науки',Business:'Бизнес',
    'Computer Science':'Информатика',Education:'Педагогика',Engineering:'Инженерное дело',
    'Health Sciences':'Медицина и здоровье',Law:'Право','Natural Sciences':'Естественные науки'});
  numeric('high_school_gpa','Средний школьный балл','из 4',0,4);
  numeric('admission_score','Вступительный балл','из 100',0,100);
  numeric('attendance_pct','Посещаемость','%',0,100);
  numeric('study_hours_week','Самостоятельная учёба','ч/нед.',0,168);
  numeric('part_time_job_hours','Оплачиваемая работа','ч/нед.',0,168);
  numeric('lms_logins_week','Входы в учебную систему','раз/нед.',0,10000);
  numeric('ai_tool_hours_week','Использование ИИ для учёбы','ч/нед.',0,168);
  numeric('stress_index','Индекс стресса','из 10',1,10);
  numeric('commute_km','Расстояние до вуза','км',0,10000);
  numeric('financial_aid_usd_k','Финансовая помощь','тыс. долл. США',0,10000);
  options('tuition_debt','Просрочка оплаты обучения',yesNo);
  numeric('sem1_gpa','Средний балл за первый семестр','из 4',0,4);
  numeric('sem1_credits_passed_pct','Сданные кредиты первого семестра','%',0,100);

  function validate(row) {
    const clean = {};
    for (const [key,field] of Object.entries(fields)) {
      const value = String(row[key] ?? '').trim();
      if (field.choices) {
        if (!Object.hasOwn(field.choices,value)) throw Error('Проверьте поле «'+field.label+'».');
        clean[key] = value;
      } else {
        const n = Number(value.replace(',','.'));
        if (!value || !Number.isFinite(n) || n < field.min || n > field.max || (field.integer && !Number.isInteger(n))) {
          throw Error('Поле «'+field.label+'» должно содержать число от '+field.min+' до '+field.max+'.');
        }
        clean[key] = n;
      }
    }
    return clean;
  }

  function score(model, input) {
    if(model.kind==='Ensemble') {
      const parts=model.models.map(m=>score(m,input));
      const contributions=Object.fromEntries(Object.keys(fields).map(k=>[k,parts.reduce((sum,p,i)=>sum+model.blend[i]*p.contributions[k],0)]));
      const base=parts.reduce((sum,p,i)=>sum+model.blend[i]*p.base,0);
      const logit=base+Object.values(contributions).reduce((a,b)=>a+b,0), value=1/(1+Math.exp(-logit));
      return {score:value,probability:value,label:Number(value>=model.threshold),base,logit,contributions,top:Object.entries(contributions).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,3)};
    }
    const row = validate(input), enc = model.encoder;
    const keys = [...enc.numeric];
    const x = keys.map((k,i)=>(Number(row[k])-enc.mean[i])/enc.scale[i]);
    for (const [key,values] of Object.entries(enc.categories)) {
      for (const value of values) { x.push(Number(row[key]===value)); keys.push(key); }
    }
    const contributions = Object.fromEntries(Object.keys(fields).map(k=>[k,0]));
    let base = 0;
    if (model.kind === 'BasisLR') {
      base = model.base;
      x.forEach((value,i)=>{
        contributions[keys[i]] += (value-model.center[i])*model.beta[i];
      });
      model.terms.forEach(([kind,j,arg],index)=>{
        const i = x.length+index;
        const value = kind==='hinge' ? Math.max(0,x[j]-arg) : x[j]*x[arg];
        const effect = (value-model.center[i])*model.beta[i];
        if (kind==='product' && j!==arg) {
          contributions[keys[j]] += effect/2;
          contributions[keys[arg]] += effect/2;
        } else {
          contributions[keys[j]] += effect;
        }
      });
    } else if (model.kind === 'LR' || model.kind === 'ResidualMLP') {
      base = model.weights[0];
      const centers = x.map((_,i)=>i < enc.numeric.length ? 0 : model.frequency[i-enc.numeric.length]);
      x.forEach((value,i)=>{
        base += model.weights[i+1]*centers[i];
        contributions[keys[i]] += model.weights[i+1]*(value-centers[i]);
      });
      if (model.kind === 'ResidualMLP') {
        model.hidden.forEach((weights,j)=>{
          const center = weights.reduce((sum,w,i)=>sum+w*centers[i],model.hidden_bias[j]);
          const steps = weights.map((w,i)=>w*(x[i]-centers[i]));
          const delta = steps.reduce((sum,v)=>sum+v,0);
          const atCenter = Math.tanh(center);
          // Integrated gradients along the straight path from the training means.
          const slope = Math.abs(delta)<1e-8 ? 1-atCenter**2 : (Math.tanh(center+delta)-atCenter)/delta;
          base += model.output_weights[j]*atCenter;
          steps.forEach((step,i)=>{ contributions[keys[i]] += model.output_weights[j]*slope*step; });
        });
      }
    } else if (model.kind === 'CatBoost') {
      const [scale,bias] = model.scale_bias;
      base = bias[0];
      for (const tree of model.trees) {
        // At every depth, average the possible leaves using training covers.
        // Changes along this student's path telescope to the selected leaf value.
        let path = 0, previous = 0;
        for (let d=0; d<=tree.splits.length; d++) {
          const stride = 2**d;
          let total=0, cover=0;
          for (let j=path; j<tree.leaves.length; j+=stride) {
            total += tree.covers[j]*tree.leaves[j]; cover += tree.covers[j];
          }
          const avg = d===tree.splits.length ? tree.leaves[path] : cover ? total/cover : previous;
          if (d===0) base += scale*avg;
          else contributions[keys[tree.splits[d-1][0]]] += scale*(avg-previous);
          if (d<tree.splits.length) {
            const [feature,border] = tree.splits[d];
            if (Math.fround(x[feature])>border) path+=stride;
          }
          previous=avg;
        }
      }
    } else if (model.kind === 'LightGBM') {
      for (let node of model.trees) {
        const value = n => n.leaf_value ?? n.internal_value;
        base += value(node);
        while (node.split_feature !== undefined) {
          const next = x[node.split_feature]<=node.threshold ? node.left_child : node.right_child;
          contributions[keys[node.split_feature]] += value(next)-value(node);
          node=next;
        }
      }
    } else throw Error('Неизвестный формат модели.');
    const logit=Object.values(contributions).reduce((a,b)=>a+b,base);
    const probability=1/(1+Math.exp(-logit));
    const top=Object.entries(contributions).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,3);
    return {score:probability, probability, label:Number(probability>=model.threshold), base, logit, contributions, top};
  }

  function parseCSV(input) {
    const text=input.replace(/^\uFEFF/,'').trimEnd();
    const rows=[]; let row=[], cell='', quoted=false, closed=false;
    for (let i=0;i<text.length;i++) {
      const c=text[i];
      if (quoted) {
        if (c!=='"') cell+=c;
        else if (text[i+1]==='"') {cell+='"'; i++;}
        else {quoted=false; closed=true;}
      } else if (c===',') {row.push(cell); cell=''; closed=false;}
      else if (c==='\n'||c==='\r') {
        if (c==='\r' && text[i+1]==='\n') i++;
        row.push(cell); rows.push(row); row=[]; cell=''; closed=false;
      } else if (c==='"' && !cell && !closed) quoted=true;
      else if (closed || c==='"') throw Error('Проверьте кавычки в CSV.');
      else cell+=c;
    }
    if (quoted) throw Error('В CSV не закрыты кавычки.');
    row.push(cell); rows.push(row);
    const header=rows.shift();
    if (new Set(header).size!==header.length || header.some(k=>!k)) throw Error('Пустой или повторяющийся заголовок CSV.');
    if (!rows.length) throw Error('CSV не содержит строк данных.');
    return {header, rows:rows.map((r,i)=>{
      if(r.length!==header.length) throw Error('Строка '+(i+2)+': число полей отличается от заголовка.');
      return Object.fromEntries(header.map((k,j)=>[k,r[j]]));
    })};
  }

  function byId(csv, features=false) {
    const required=features ? ['id',...Object.keys(fields)] : ['id'];
    for (const k of required) if(!csv.header.includes(k)) throw Error('Нет столбца '+k+'.');
    const map=new Map();
    for(const row of csv.rows) {
      if(!/^\d+$/.test(row.id)||map.has(row.id)) throw Error('Пустой, повторный или некорректный ID: '+row.id);
      if(features) {
        try { validate(row); } catch(e) {throw Error('ID '+row.id+' — '+e.message);}
      }
      map.set(row.id,row);
    }
    return map;
  }
  function display(key,val) {
    const f=fields[key];
    return f.choices ? f.choices[val] : Number(val).toLocaleString('ru-RU')+' '+f.unit;
  }
  globalThis.Curator={fields,validate,score,parseCSV,byId,display};
})();

