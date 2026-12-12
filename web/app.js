(function(){'use strict';const $=id=>document.getElementById(id),fields=Curator.fields;
const groups={'Студент':['age_at_enrollment','gender','program','international','first_generation'],'Поступление':['high_school_gpa','admission_score'],'Учебная активность':['attendance_pct','study_hours_week','lms_logins_week','ai_tool_hours_week'],'Условия обучения':['scholarship','part_time_job_hours','stress_index','commute_km','financial_aid_usd_k','tuition_debt'],'Первый семестр':['sem1_gpa','sem1_credits_passed_pct']};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(n,d=3)=>Number(n).toLocaleString('ru-RU',{minimumFractionDigits:d,maximumFractionDigits:d});
$('fields').innerHTML=Object.entries(groups).map(([name,keys])=>`<fieldset><legend>${name}</legend><div class="group">${keys.map(k=>{const f=fields[k];return `<label for="${k}">${esc(f.label)}${f.unit?' ('+esc(f.unit)+')':''}${f.choices?`<select id="${k}" name="${k}" required aria-describedby="error-${k}"><option value="">Выберите</option>${Object.entries(f.choices).map(([v,t])=>`<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select>`:`<input id="${k}" name="${k}" type="number" min="${f.min}" max="${f.max}" step="${f.integer?'1':'any'}" required aria-describedby="error-${k}">`}<span class="field-error" id="error-${k}"></span></label>`;}).join('')}</div></fieldset>`).join('');
const empty=$('result').innerHTML;
function clearErrors(){for(const k of Object.keys(fields)){$('error-'+k).textContent='';$(k).removeAttribute('aria-invalid');$(k).classList.remove('invalid');}$('formError').textContent='';}
const example = $('example');
CURATOR_EXAMPLES.forEach(({name}, index) => example.add(new Option(name, String(index))));
function stale() {
  if (!hasPrediction) return;
  hasPrediction = false;
  $('result').innerHTML='<p class="stale" role="status">Данные изменились. Рассчитайте прогноз заново.</p>';
}
$('form').oninput = () => { example.value = ''; stale(); };
$('form').onchange = $('form').oninput;
example.onchange = () => {
  stale();
  if (example.value === '') return;
  clearErrors();
  const {values} = CURATOR_EXAMPLES[Number(example.value)];
  for (const key of Object.keys(fields)) $(key).value = values[key];
  stale();
};
$('form').onreset=()=>{clearErrors();example.value='';hasPrediction=false;$('result').innerHTML=empty;};
function planItems(row, contributions) {
  return studentSupport(row, contributions).map(({text,keys}) => {
    const reason = keys.map(key => fields[key].label+' — '+Curator.display(key,row[key])).join(', ');
    return {text, reason};
  });
}
function support(row, contributions) {
  const items = planItems(row, contributions);
  return `<section class="support" aria-label="Что можно предложить студенту">
    <h3>Что можно предложить студенту</h3><ul>${items.map(({text,reason})=>'<li>'+esc(text)+(reason?'<small>'+esc(reason)+'</small>':'')+'</li>').join('')}</ul>
    <button type="button" class="copy-plan">Скопировать план встречи</button><p class="copy-status" role="status"></p>
    <textarea class="manual-plan" readonly hidden aria-label="План для ручного копирования">${esc(items.map(({text,reason})=>reason ? text+'\n'+reason : text).join('\n\n'))}</textarea></section>`;
}
document.addEventListener('click', async event => {
  const button = event.target.closest('.copy-plan');
  if (!button || button.closest('[hidden]')) return;
  const section = button.closest('.support');
  const status = section.querySelector('.copy-status'), manual = section.querySelector('textarea');
  status.textContent = '';
  try {
    await navigator.clipboard.writeText(manual.value);
    status.textContent = 'План скопирован';
    manual.hidden = true;
  } catch {
    manual.hidden = false;
    status.textContent = 'Выделите и скопируйте план';
    manual.focus(); manual.select();
  }
});
function direction(value) {
  if (fmt(Math.abs(value),2) === fmt(0,2)) return 'Без заметного вклада';
  return value < 0 ? 'Снижает риск' : 'Повышает риск';
}
let hasPrediction = false;
function render(row,s) { return `<div class="prediction"><h3>${s.label?'Повышенный риск':'Высокий риск не выявлен'}</h3><p>Оценка риска</p><p class="score" data-score="${s.score}" data-label="${s.label}">${fmt(s.score,4)} из 1</p></div><h3>Основные факторы</h3><ul class="factors">${s.top.map(([k,v])=>`<li class="factor"><strong>${esc(fields[k].label)}</strong><p>${esc(Curator.display(k,row[k]))}</p><span class="direction ${Number(Math.abs(v).toFixed(2)) === 0 ? 'neutral' : v<0?'down':''}">${direction(v)}</span></li>`).join('')}</ul>${s.label === 1 ? support(row,s.contributions) : ''}`; }
$('form').onsubmit=e=>{e.preventDefault();stale();clearErrors();let first=null;const raw=Object.fromEntries(new FormData(e.target));
for(const [k,f] of Object.entries(fields)){const el=$(k);let error='';if(!raw[k])error='Заполните поле.';else if(!el.checkValidity())error=f.choices?'Выберите значение из списка.':`Введите ${f.integer?'целое ':''}число от ${f.min} до ${f.max}.`;else if(f.choices&&!Object.hasOwn(f.choices,raw[k]))error='Выберите значение из списка.';
if(error){$('error-'+k).textContent=error;el.setAttribute('aria-invalid','true');el.classList.add('invalid');first=first||el;}}
if(first){$('formError').textContent='Проверьте отмеченные поля.';first.focus();return;}
try{const row=Curator.validate(raw),s=Curator.score(CURATOR_MODEL,row);hasPrediction=true;$('result').innerHTML=render(row,s);$('resultHeading').focus({preventScroll:true});if(innerWidth<761)$('resultHeading').scrollIntoView({block:'start'});
}catch(error){$('formError').textContent=error.message;}};
})();
