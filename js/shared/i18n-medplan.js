/**
 * Strings for the agreed plan (v486, DOCS §2.38): a medicine the person and
 * their prescriber have agreed not to take for now, or to take at a lower
 * dose. Used by 💊 My medicines and the medication question's chips
 * (js/journal-meds.js), Before / after, the PDF and the New features sheet.
 * All ten languages (machine translated). Added with BB.i18n.extend under the
 * `medPlan` namespace. Loaded on journal.html and index.html.
 *
 * @file js/shared/i18n-medplan.js
 */
(function () {
  'use strict';
  if (!window.BB || !BB.i18n || !BB.i18n.extend) return;
  var S = {
    en: {
      usual: 'Take it as usual', off: 'Not taking for now', low: 'Lower dose',
      legend: "What you've agreed with your prescriber",
      lowDose: 'Agreed dose', since: 'Since', again: 'Taking it as usual again from', earlier: 'Earlier',
      tagOff: 'Not taking, agreed since {date}', tagLow: '{dose}, agreed since {date}',
      chipOff: 'Not taking, agreed', chipLow: 'Agreed dose', noteOff: '{name}: not taken, as agreed',
      rowOff: 'Not taken, as agreed: {n}', rowLow: 'At the agreed dose: {n}',
      evOff: '{name}: not taking for now, agreed', evLow: '{name}: agreed dose {dose}', evEnd: '{name}: back to usual',
      needDose: 'Please type the agreed dose.', badDate: 'Please pick a date, today or earlier.',
      remPaused: "Paused while you're not taking it.",
      wnTitle: 'Agreed changes to your medicines',
      wnBody: 'Not taking a medicine for now, or on a lower dose, as agreed with your prescriber? Say so with ✏️ in My medicines, and those days count as taken.'
    },
    es: {
      usual: 'La tomo como siempre', off: 'No la tomo por ahora', low: 'Dosis más baja',
      legend: 'Lo que has acordado con quien te la receta',
      lowDose: 'Dosis acordada', since: 'Desde', again: 'Vuelvo a tomarla como siempre desde', earlier: 'Antes',
      tagOff: 'No la tomo, acordado desde el {date}', tagLow: '{dose}, acordado desde el {date}',
      chipOff: 'No la tomo, acordado', chipLow: 'Dosis acordada', noteOff: '{name}: no tomado, según lo acordado',
      rowOff: 'No tomado, según lo acordado: {n}', rowLow: 'Con la dosis acordada: {n}',
      evOff: '{name}: no lo tomo por ahora, acordado', evLow: '{name}: dosis acordada {dose}', evEnd: '{name}: como siempre otra vez',
      needDose: 'Escribe la dosis acordada.', badDate: 'Elige una fecha, hoy o anterior.',
      remPaused: 'En pausa mientras no la tomas.',
      wnTitle: 'Cambios acordados en tus medicamentos',
      wnBody: '¿No tomas un medicamento por ahora, o tomas una dosis más baja, de acuerdo con quien te lo receta? Indícalo con ✏️ en Mis medicamentos y esos días cuentan como tomados.'
    },
    fr: {
      usual: 'Je le prends comme d’habitude', off: 'Je ne le prends pas pour le moment', low: 'Dose plus faible',
      legend: 'Ce que tu as convenu avec ton médecin prescripteur',
      lowDose: 'Dose convenue', since: 'Depuis', again: 'Repris comme d’habitude à partir du', earlier: 'Avant',
      tagOff: 'Pas pris, convenu depuis le {date}', tagLow: '{dose}, convenu depuis le {date}',
      chipOff: 'Pas pris, convenu', chipLow: 'Dose convenue', noteOff: '{name} : pas pris, comme convenu',
      rowOff: 'Pas pris, comme convenu : {n}', rowLow: 'À la dose convenue : {n}',
      evOff: '{name} : pas pris pour le moment, convenu', evLow: '{name} : dose convenue {dose}', evEnd: '{name} : comme d’habitude à nouveau',
      needDose: 'Indique la dose convenue.', badDate: 'Choisis une date, aujourd’hui ou avant.',
      remPaused: 'En pause tant que tu ne le prends pas.',
      wnTitle: 'Changements convenus pour tes médicaments',
      wnBody: 'Tu ne prends pas un médicament pour le moment, ou une dose plus faible, en accord avec ton médecin ? Indique-le avec ✏️ dans Mes médicaments : ces jours comptent comme pris.'
    },
    de: {
      usual: 'Ich nehme es wie gewohnt', off: 'Ich nehme es vorerst nicht', low: 'Niedrigere Dosis',
      legend: 'Was du mit deiner Ärztin oder deinem Arzt vereinbart hast',
      lowDose: 'Vereinbarte Dosis', since: 'Seit', again: 'Wieder wie gewohnt ab', earlier: 'Früher',
      tagOff: 'Nehme ich nicht, vereinbart seit {date}', tagLow: '{dose}, vereinbart seit {date}',
      chipOff: 'Nicht genommen, vereinbart', chipLow: 'Vereinbarte Dosis', noteOff: '{name}: nicht genommen, wie vereinbart',
      rowOff: 'Nicht genommen, wie vereinbart: {n}', rowLow: 'Mit der vereinbarten Dosis: {n}',
      evOff: '{name}: vorerst nicht, vereinbart', evLow: '{name}: vereinbarte Dosis {dose}', evEnd: '{name}: wieder wie gewohnt',
      needDose: 'Bitte gib die vereinbarte Dosis ein.', badDate: 'Bitte wähle ein Datum, heute oder früher.',
      remPaused: 'Pausiert, solange du es nicht nimmst.',
      wnTitle: 'Vereinbarte Änderungen bei deinen Medikamenten',
      wnBody: 'Nimmst du ein Medikament vorerst nicht oder niedriger dosiert, wie ärztlich vereinbart? Gib es mit ✏️ in Meine Medikamente an, dann zählen diese Tage als genommen.'
    },
    it: {
      usual: 'Lo prendo come al solito', off: 'Per ora non lo prendo', low: 'Dose più bassa',
      legend: 'Cosa hai concordato con chi te lo prescrive',
      lowDose: 'Dose concordata', since: 'Dal', again: 'Di nuovo come al solito dal', earlier: 'Prima',
      tagOff: 'Non lo prendo, concordato dal {date}', tagLow: '{dose}, concordato dal {date}',
      chipOff: 'Non preso, concordato', chipLow: 'Dose concordata', noteOff: '{name}: non preso, come concordato',
      rowOff: 'Non preso, come concordato: {n}', rowLow: 'Alla dose concordata: {n}',
      evOff: '{name}: per ora non preso, concordato', evLow: '{name}: dose concordata {dose}', evEnd: '{name}: di nuovo come al solito',
      needDose: 'Scrivi la dose concordata.', badDate: 'Scegli una data, oggi o prima.',
      remPaused: 'In pausa finché non lo prendi.',
      wnTitle: 'Modifiche concordate ai tuoi farmaci',
      wnBody: 'Per ora non prendi un farmaco, o ne prendi una dose più bassa, d’accordo con chi te lo prescrive? Indicalo con ✏️ in I miei farmaci e quei giorni contano come presi.'
    },
    pt: {
      usual: 'Tomo como habitual', off: 'Não tomo por agora', low: 'Dose mais baixa',
      legend: 'O que combinaste com quem te receita',
      lowDose: 'Dose combinada', since: 'Desde', again: 'Volto a tomar como habitual a partir de', earlier: 'Antes',
      tagOff: 'Não tomo, combinado desde {date}', tagLow: '{dose}, combinado desde {date}',
      chipOff: 'Não tomado, combinado', chipLow: 'Dose combinada', noteOff: '{name}: não tomado, como combinado',
      rowOff: 'Não tomado, como combinado: {n}', rowLow: 'Na dose combinada: {n}',
      evOff: '{name}: não tomo por agora, combinado', evLow: '{name}: dose combinada {dose}', evEnd: '{name}: de novo como habitual',
      needDose: 'Escreve a dose combinada.', badDate: 'Escolhe uma data, hoje ou anterior.',
      remPaused: 'Em pausa enquanto não o tomas.',
      wnTitle: 'Alterações combinadas nos teus medicamentos',
      wnBody: 'Não tomas um medicamento por agora, ou tomas uma dose mais baixa, como combinado com quem te receita? Indica-o com ✏️ em Os meus medicamentos e esses dias contam como tomados.'
    },
    nl: {
      usual: 'Ik neem het zoals gewoonlijk', off: 'Ik neem het voorlopig niet', low: 'Lagere dosis',
      legend: 'Wat je met je voorschrijver hebt afgesproken',
      lowDose: 'Afgesproken dosis', since: 'Sinds', again: 'Weer zoals gewoonlijk vanaf', earlier: 'Eerder',
      tagOff: 'Neem ik niet, afgesproken sinds {date}', tagLow: '{dose}, afgesproken sinds {date}',
      chipOff: 'Niet genomen, afgesproken', chipLow: 'Afgesproken dosis', noteOff: '{name}: niet genomen, zoals afgesproken',
      rowOff: 'Niet genomen, zoals afgesproken: {n}', rowLow: 'Met de afgesproken dosis: {n}',
      evOff: '{name}: voorlopig niet, afgesproken', evLow: '{name}: afgesproken dosis {dose}', evEnd: '{name}: weer zoals gewoonlijk',
      needDose: 'Vul de afgesproken dosis in.', badDate: 'Kies een datum, vandaag of eerder.',
      remPaused: 'Gepauzeerd zolang je het niet neemt.',
      wnTitle: 'Afgesproken wijzigingen in je medicijnen',
      wnBody: 'Neem je een medicijn voorlopig niet, of een lagere dosis, zoals afgesproken met je voorschrijver? Geef het aan met ✏️ in Mijn medicijnen, dan tellen die dagen als genomen.'
    },
    pl: {
      usual: 'Biorę jak zwykle', off: 'Na razie nie biorę', low: 'Niższa dawka',
      legend: 'Co ustalono z lekarzem prowadzącym',
      lowDose: 'Ustalona dawka', since: 'Od', again: 'Znowu jak zwykle od', earlier: 'Wcześniej',
      tagOff: 'Nie biorę, ustalone od {date}', tagLow: '{dose}, ustalone od {date}',
      chipOff: 'Nie biorę, ustalone', chipLow: 'Ustalona dawka', noteOff: '{name}: nie wzięto, zgodnie z ustaleniami',
      rowOff: 'Nie wzięto, zgodnie z ustaleniami: {n}', rowLow: 'W ustalonej dawce: {n}',
      evOff: '{name}: na razie bez leku, ustalone', evLow: '{name}: ustalona dawka {dose}', evEnd: '{name}: znowu jak zwykle',
      needDose: 'Wpisz ustaloną dawkę.', badDate: 'Wybierz datę: dzisiejszą lub wcześniejszą.',
      remPaused: 'Wstrzymane, dopóki nie bierzesz tego leku.',
      wnTitle: 'Ustalone zmiany w lekach',
      wnBody: 'Na razie nie bierzesz jakiegoś leku albo bierzesz niższą dawkę, zgodnie z ustaleniami z lekarzem? Zaznacz to przez ✏️ w Moje leki, a te dni będą liczone jako wzięte.'
    },
    sv: {
      usual: 'Jag tar den som vanligt', off: 'Jag tar den inte just nu', low: 'Lägre dos',
      legend: 'Vad du har kommit överens om med din läkare',
      lowDose: 'Överenskommen dos', since: 'Sedan', again: 'Som vanligt igen från', earlier: 'Tidigare',
      tagOff: 'Tar den inte, överenskommet sedan {date}', tagLow: '{dose}, överenskommet sedan {date}',
      chipOff: 'Tar den inte, överenskommet', chipLow: 'Överenskommen dos', noteOff: '{name}: inte tagen, enligt överenskommelse',
      rowOff: 'Inte tagen, enligt överenskommelse: {n}', rowLow: 'Med överenskommen dos: {n}',
      evOff: '{name}: tas inte just nu, överenskommet', evLow: '{name}: överenskommen dos {dose}', evEnd: '{name}: som vanligt igen',
      needDose: 'Skriv den överenskomna dosen.', badDate: 'Välj ett datum, i dag eller tidigare.',
      remPaused: 'Pausad så länge du inte tar den.',
      wnTitle: 'Överenskomna ändringar av dina mediciner',
      wnBody: 'Tar du inte en medicin just nu, eller en lägre dos, enligt överenskommelse med din läkare? Ange det med ✏️ i Mina mediciner, så räknas de dagarna som tagna.'
    },
    zh: {
      usual: '照常服用', off: '暂时不服用', low: '较低剂量',
      legend: '你与开药医生商定的安排',
      lowDose: '商定的剂量', since: '开始日期', again: '恢复照常服用的日期', earlier: '以前',
      tagOff: '不服用，自 {date} 起商定', tagLow: '{dose}，自 {date} 起商定',
      chipOff: '不服用，已商定', chipLow: '商定的剂量', noteOff: '{name}：按商定未服用',
      rowOff: '按商定未服用：{n}', rowLow: '按商定剂量服用：{n}',
      evOff: '{name}：暂时不服用，已商定', evLow: '{name}：商定剂量 {dose}', evEnd: '{name}：恢复照常服用',
      needDose: '请输入商定的剂量。', badDate: '请选择今天或更早的日期。',
      remPaused: '不服用期间已暂停。',
      wnTitle: '商定的用药变化',
      wnBody: '按照与开药医生的商定，暂时不服用某种药物，或服用较低剂量？在“我的药物”中点 ✏️ 注明，这些天就会算作已服用。'
    }
  };
  Object.keys(S).forEach(function (code) { BB.i18n.extend(code, { medPlan: S[code] }); });
})();
