// Пороги описывают ситуации для беседы и применяются только при выборе совета.
const studentSupport = (() => {
  const limits = {
    lowSemesterGpa: 2.5,      // Балл за семестр ниже 2,5 из 4.
    lowCreditsPct: 75,        // Закрыто меньше трёх четвертей кредитов.
    lowAttendancePct: 75,     // Посещено меньше трёх четвертей занятий.
    fewStudyHours: 8,         // Меньше восьми часов самостоятельной учёбы за неделю.
    fewPlatformVisits: 4,     // Меньше четырёх входов за неделю.
    heavyWorkHours: 20,       // Работа занимает от двадцати часов за неделю.
    longCommuteKm: 40,        // Дорога до вуза составляет не менее сорока километров.
    lowAdmissionScore: 65,    // Вступительный балл ниже 65 из 100.
    highStress: 7             // Студент оценил стресс на семь баллов из десяти или выше.
  };
  return function recommendations(row, contributions) {
    const options = [];
    function add(strength, keys, text) {
      if (strength > 0) options.push({strength, keys, text});
    }
    function signal(key, applies) {
      return applies ? Math.max(0, contributions[key]) : 0;
    }
    const grades = signal('sem1_gpa', row.sem1_gpa < limits.lowSemesterGpa);
    const credits = signal('sem1_credits_passed_pct', row.sem1_credits_passed_pct < limits.lowCreditsPct);
    if (grades && credits) {
      add(Math.max(grades, credits), ['sem1_gpa','sem1_credits_passed_pct'], 'Составить план восстановления: решить, какие дисциплины закрывать в первую очередь');
    } else {
      add(grades, ['sem1_gpa'], 'Выбрать предметы с самыми низкими оценками и записаться на консультации к преподавателям');
      add(credits, ['sem1_credits_passed_pct'], 'Уточнить, какие дисциплины ещё нужно закрыть, и согласовать сроки пересдач');
    }
    add(signal('attendance_pct', row.attendance_pct < limits.lowAttendancePct), ['attendance_pct'], 'Уточнить, какие занятия пропущены, и составить план, как наверстать материал');
    add(signal('study_hours_week', row.study_hours_week < limits.fewStudyHours), ['study_hours_week'], 'Выделить в расписании время для самостоятельной подготовки и начать с ближайших заданий');
    add(signal('lms_logins_week', row.lms_logins_week < limits.fewPlatformVisits), ['lms_logins_week'], 'Вместе проверить доступ к учебной платформе и найти задания и сроки сдачи');
    add(signal('commute_km', row.commute_km >= limits.longCommuteKm), ['commute_km'], 'Посмотреть, можно ли сократить число поездок или перенести часть консультаций в онлайн');
    add(signal('admission_score', row.admission_score < limits.lowAdmissionScore && (grades || credits)), ['admission_score', ...(grades ? ['sem1_gpa'] : []), ...(credits ? ['sem1_credits_passed_pct'] : [])], 'Проверить, какие базовые темы мешают учиться, и подобрать материалы для повторения');
    add(signal('stress_index', row.stress_index >= limits.highStress), ['stress_index'], 'Обсудить, какие задачи сейчас перегружают, и выбрать, с чего начать на этой неделе');

    const work = signal('part_time_job_hours', row.part_time_job_hours >= limits.heavyWorkHours);
    const debt = signal('tuition_debt', row.tuition_debt === '1');
    if (debt && work) {
      add(Math.max(debt, work), ['tuition_debt','part_time_job_hours'], 'Обсудить финансовую помощь и варианты графика, чтобы работа меньше мешала учёбе');
    } else {
      add(work, ['part_time_job_hours'], 'Сверить рабочие смены с расписанием занятий и сроками сдачи работ');
      add(debt, ['tuition_debt'], 'Помочь связаться с отделом оплаты и уточнить условия рассрочки или финансовой помощи');
    }
    if (!options.length) return [{text:'Спросить студента, что сейчас мешает учёбе и какая помощь ему нужна',keys:[]}];
    return options.sort((a,b) => b.strength-a.strength).slice(0,3);
  };
})();
