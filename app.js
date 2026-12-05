const dayLabels = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"];
const shortDayLabels = ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"];
const searchInput = document.querySelector("#schedule-search");
const weekSelect = document.querySelector("#week-select");
const dayPicker = document.querySelector("#day-picker");
const scheduleList = document.querySelector("#schedule-list");
const selectedDateLabel = document.querySelector("#selected-date");
const lessonCount = document.querySelector("#lesson-count");
const previousWeekButton = document.querySelector("#previous-week");
const nextWeekButton = document.querySelector("#next-week");
const todayButton = document.querySelector("#today-button");
const materialsDialog = document.querySelector("#materials-dialog");
const materialsTitle = document.querySelector("#materials-title");
const materialsDescription = document.querySelector("#materials-description");
const materialsTopic = document.querySelector("#materials-topic");
const materialsQuestions = document.querySelector("#materials-questions");
const materialsLink = document.querySelector("#materials-link");
const materialsPreview = document.querySelector("#materials-preview");
const materialsCloseButton = document.querySelector("#materials-close");

const courseMaterials = [
  {
    id: "business-law",
    pattern: /хозяйственное право/i,
    title: "Хозяйственное право",
    source: "Учебная программа для специальности «Экономическое право», 2023",
    path: "./materials/business-law.pdf",
    firstPage: 62,
  },
  {
    id: "civil-procedure",
    pattern: /гражданский процесс|гражд\.\s*проц\./i,
    title: "Гражданский процесс",
    source: "Учебная программа для специальности «Экономическое право», 2026",
    path: "./materials/civil-procedure.pdf",
    firstPage: 33,
  },
  {
    id: "civil-law-part-2",
    pattern: /гражданское право \(часть 2\)|гражд\.\s*право \(часть 2\)/i,
    title: "Гражданское право (часть 2)",
    source: "Учебная программа для специальности «Экономическое право», 2025",
    path: "./materials/civil-law-part-2.pdf",
    firstPage: 30,
  },
  {
    id: "criminalistics",
    pattern: /^[ \t]*(?:криминалистика|крим[-.][ \t]*ка)(?=[ \t\r\n]|$)/i,
    title: "Криминалистика",
    source: "Учебно-методическая карта для специальности «Экономическое право»",
    path: "./materials/criminalistics.pdf",
    firstPage: 1,
  },
  {
    id: "accounting-and-audit",
    pattern: /бухгалтерский учет и аудит|БУиА/i,
    title: "Бухгалтерский учет и аудит",
    source: "Учебная программа для специальности «Экономическое право», 2023",
    path: "./materials/accounting-and-audit.pdf",
    firstPage: 30,
  },
  {
    id: "finance-and-financial-market",
    pattern: /^[ \t]*(?:финансы и финансовый рынок|фифр)(?=[ \t\r\n]|$)/i,
    title: "Финансы и финансовый рынок",
    source: "Учебная программа для специальности «Экономическое право», 2025",
    path: "./materials/finance-and-financial-market.pdf",
    firstPage: 11,
  },
];

let schedule;
let questionPages;
let questionCatalog;
let selectedWeek = "";
let selectedDay = 0;

function parseDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(value, amount) {
  const date = parseDate(value);
  date.setDate(date.getDate() + amount);
  return toIsoDate(date);
}

function dateLabel(value, options) {
  return new Intl.DateTimeFormat("ru-RU", options).format(parseDate(value)).toLocaleLowerCase("ru-RU");
}

function weekLabel(value) {
  const endDate = addDays(value, 5);
  const start = dateLabel(value, { day: "numeric", month: "short" }).replace(/\.$/, "");
  const end = dateLabel(endDate, { day: "numeric", month: "short" }).replace(/\.$/, "");
  const endYear = parseDate(endDate).getFullYear();
  const year = parseDate(value).getFullYear();
  return `${start} — ${end} ${endYear === year ? year : endYear}`;
}

function pluralizeLessons(count) {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return `${count} занятий`;
  if (last === 1) return `${count} занятие`;
  if (last >= 2 && last <= 4) return `${count} занятия`;
  return `${count} занятий`;
}

function nearestWeekIndex(date) {
  const normalizedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  const exactWeek = schedule.weeks.findIndex((week) => {
    const first = parseDate(week);
    const last = parseDate(addDays(week, 5));
    return normalizedDate >= first && normalizedDate <= last;
  });
  if (exactWeek !== -1) return exactWeek;

  const requested = normalizedDate.getTime();
  return schedule.weeks.reduce((bestIndex, week, index) => {
    const distance = Math.abs(parseDate(week).getTime() - requested);
    const bestDistance = Math.abs(parseDate(schedule.weeks[bestIndex]).getTime() - requested);
    return distance < bestDistance ? index : bestIndex;
  }, 0);
}

function dayIndex(date) {
  return (date.getDay() + 6) % 7;
}

function entriesForDate(date) {
  return schedule.entries.filter((entry) => entry.date === date);
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function lessonType(entry) {
  const lines = entry.subject.split(/\r?\n/).map((line) => line.trim());
  if (lines.some((line) => /лекция/i.test(line))) return "Лекция";
  if (lines.some((line) => /(?:^|\s)пр\s*$/i.test(line))) return "Практическое занятие";
  if (lines.some((line) => /(?:^|\s)с\s*$/i.test(line))) return "Семинар";
  return "";
}

function topicLabel(entry) {
  const withMarker = entry.subject.match(/(?:^|\s)т\.?\s*([\d][\d.,\s–-]*)(?=\s|$)/i);
  const topic = withMarker || entry.subject.match(/(?:^|\s)([\d]+(?:[.,][\d]+)*(?:\s*[-–,]\s*[\d]+(?:[.,][\d]+)*)?)\s+(?:с|пр)(?:\s|$)/i);
  return topic ? `Тема ${topic[1].trim().replace(/\s+/g, "")}` : "";
}

function materialForEntry(entry) {
  return courseMaterials.find((material) => material.pattern.test(entry.subject));
}

function topicNumbers(value) {
  const parts = value.replace(/[–—]/g, "-").split(",");
  const numbers = [];

  for (const part of parts) {
    const trimmed = part.trim();
    const range = trimmed.match(/^(\d+)-(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (end < start || end - start > 100) return [];
      for (let number = start; number <= end; number += 1) numbers.push(String(number));
      continue;
    }

    const number = trimmed.match(/^(\d+(?:\.\d+)?)$/);
    if (!number) return [];
    numbers.push(number[1]);
  }

  return numbers.sort((a, b) => Number(a) - Number(b));
}

function questionPageFor(material, topic) {
  const subject = questionPages?.subjects?.[material.id];
  if (!subject || !topic) return null;

  const requestedTopics = topicNumbers(topic.replace(/^Тема\s+/i, ""));
  if (requestedTopics.length === 0) return null;
  const requestedKey = requestedTopics.join(",");
  const topicGroups = Object.entries(subject.topics)
    .map(([code, page]) => ({ topics: topicNumbers(code), page }))
    .filter((group) => group.topics.length > 0);

  const exactGroup = topicGroups.find((group) => group.topics.join(",") === requestedKey);
  if (exactGroup) return exactGroup.page;

  const parentTopics = [...new Set(requestedTopics.map((number) => number.split(".")[0]))]
    .sort((a, b) => Number(a) - Number(b));
  if (parentTopics.join(",") !== requestedKey) {
    const parentGroup = topicGroups.find(
      (group) => group.topics.join(",") === parentTopics.join(","),
    );
    if (parentGroup) return parentGroup.page;
  }

  const pageTopics = parentTopics.length !== requestedTopics.length
    ? parentTopics
    : requestedTopics;
  if (pageTopics.length === 1) {
    const containingGroup = topicGroups
      .filter((group) => group.topics.length <= 3 && group.topics.includes(pageTopics[0]))
      .sort((a, b) => a.topics.length - b.topics.length)[0];
    if (containingGroup) return containingGroup.page;
  }

  const componentPages = pageTopics.map((number) => subject.topics[number]);
  if (componentPages.every((page) => Number.isInteger(page)) && new Set(componentPages).size === 1) {
    return componentPages[0];
  }

  return null;
}

function questionEntryFor(material, topic, type) {
  const typeKey = type === "Лекция"
    ? "lecture"
    : type === "Семинар"
      ? "seminar"
      : type === "Практическое занятие"
        ? "practical"
        : "";
  const subject = questionCatalog?.subjects?.[material.id];
  if (!subject || !topic || !typeKey) return null;

  const requestedTopics = topicNumbers(topic.replace(/^Тема\s+/i, ""));
  if (requestedTopics.length === 0) return null;

  const matches = Object.entries(subject.topics)
    .map(([code, entry]) => ({
      topics: topicNumbers(code),
      entry,
    }))
    .filter(
      (group) =>
        group.topics.length > 0 &&
        group.topics.join(",") === requestedTopics.join(","),
    );
  if (matches.length !== 1) return null;

  const questions = matches[0].entry.questions?.[typeKey];
  if (!Array.isArray(questions) || questions.length === 0) return null;
  return { page: questions[0].page, questions };
}

function openMaterials(entry, material, type) {
  const topic = topicLabel(entry);
  const questionEntry = questionEntryFor(material, topic, type);
  const sourcePage = questionPageFor(material, topic);
  const page = questionEntry?.page || sourcePage || material.firstPage;
  const column = type === "Лекция"
    ? "лекции"
    : type === "Семинар"
      ? "семинарские занятия"
      : "практические занятия";
  materialsTitle.textContent = `Вопросы по теме: ${material.title}`;
  materialsDescription.textContent = [
    type,
    topic,
    material.source,
  ].filter(Boolean).join(" · ");
  materialsTopic.textContent = questionEntry
    ? `Вопросы ниже дословно перенесены из колонки «${column}» методички.`
    : sourcePage
      ? `Тема и тип занятия указаны по расписанию. Точный список вопросов для этой пары подтвердить не удалось; открыта соответствующая страница методички.`
      : `Тема и тип занятия указаны по расписанию. Точный список вопросов и строку темы подтвердить не удалось; открыта первая страница методички.`;
  materialsQuestions.replaceChildren();
  if (questionEntry) {
    const list = makeElement("ul", "materials-question-list");
    questionEntry.questions.forEach((question) => {
      list.append(makeElement("li", "", question.text));
    });
    materialsQuestions.append(list);
  }
  materialsLink.href = `${material.path}#page=${page}`;
  materialsLink.textContent = `Открыть методичку на странице ${page}`;
  materialsPreview.src = `${material.path}#page=${page}`;
  materialsPreview.title = `Методичка: ${material.title}, страница ${page}`;
  materialsDialog.showModal();
  materialsCloseButton.focus();
}

function showEmptyState(title, message, isError = false) {
  scheduleList.replaceChildren();
  const state = makeElement("div", `empty-state${isError ? " error-state" : ""}`);
  state.setAttribute("role", isError ? "alert" : "status");
  state.append(makeElement("strong", "", title), makeElement("p", "", message));
  scheduleList.append(state);
}

function renderDayPicker() {
  const fragment = document.createDocumentFragment();
  dayLabels.forEach((day, index) => {
    const date = addDays(selectedWeek, index);
    const button = makeElement("button", `day-button${index === selectedDay ? " is-selected" : ""}`);
    button.type = "button";
    button.setAttribute("aria-pressed", String(index === selectedDay));
    button.setAttribute("aria-label", `${day}, ${dateLabel(date, { day: "numeric", month: "long" })}`);

    const main = makeElement("span", "day-button-main");
    main.append(
      makeElement("span", "day-name", shortDayLabels[index]),
      makeElement("span", "day-date", dateLabel(date, { day: "numeric" })),
    );
    button.append(main);

    const count = entriesForDate(date).length;
    if (count > 0) button.append(makeElement("span", "day-count", String(count)));

    button.addEventListener("click", () => {
      selectedDay = index;
      render();
    });
    fragment.append(button);
  });
  dayPicker.replaceChildren(fragment);
}

function makeLessonCard(entry, showDate = false) {
  const article = makeElement("article", "lesson-card");
  const timeBlock = makeElement("div", "lesson-time");
  timeBlock.append(makeElement("span", "time-indicator"));

  const time = makeElement("time", "", entry.time);
  time.dateTime = entry.time;
  timeBlock.append(time);

  const content = makeElement("div", "lesson-content");
  const periodLabel = showDate
    ? `${entry.day} · ${dateLabel(entry.date, { day: "numeric", month: "long" })}`
    : `ПАРА ${String(entry.period).padStart(2, "0")}`;
  content.append(makeElement("span", "section-kicker", periodLabel.toLocaleUpperCase("ru-RU")));

  const lines = entry.subject.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  content.append(makeElement("h3", "lesson-title", lines[0] || "Занятие"));
  if (lines.length > 1) {
    const details = makeElement("div", "lesson-details");
    lines.slice(1).forEach((line) => details.append(makeElement("span", "", line)));
    content.append(details);
  }

  const material = materialForEntry(entry);
  const type = lessonType(entry);
  if (material && type && topicLabel(entry)) {
    const materialButton = makeElement("button", "lesson-materials-button", "Узнать вопросы");
    materialButton.type = "button";
    materialButton.setAttribute("aria-haspopup", "dialog");
    materialButton.setAttribute("aria-label", `Узнать вопросы: ${material.title}, ${topicLabel(entry)}, ${type}`);
    materialButton.addEventListener("click", () => openMaterials(entry, material, type));
    content.append(materialButton);
  }

  article.append(timeBlock, content);
  return article;
}

function renderSchedule() {
  const query = searchInput.value.trim().toLocaleLowerCase("ru-RU");
  const dayDate = addDays(selectedWeek, selectedDay);
  const dayEntries = entriesForDate(dayDate).sort((a, b) => a.period - b.period);

  if (query) {
    const matches = schedule.entries
      .filter((entry) => `${entry.subject} ${entry.day} ${entry.time}`.toLocaleLowerCase("ru-RU").includes(query))
      .sort((a, b) => a.date.localeCompare(b.date) || a.period - b.period);

    lessonCount.textContent = `Найдено: ${pluralizeLessons(matches.length)} по всему расписанию`;
    if (matches.length === 0) {
      showEmptyState("Совпадений нет", "Попробуйте изменить запрос или очистить строку поиска.");
      return;
    }

    const fragment = document.createDocumentFragment();
    let activeDate = "";
    matches.forEach((entry) => {
      if (entry.date !== activeDate) {
        activeDate = entry.date;
        const heading = makeElement("div", "search-result-date");
        heading.append(
          makeElement("h3", "", dateLabel(entry.date, { weekday: "long", day: "numeric", month: "long" })),
          makeElement("span", "", weekLabel(addDays(entry.date, -dayIndex(parseDate(entry.date))))),
        );
        fragment.append(heading);
      }
      fragment.append(makeLessonCard(entry, true));
    });
    scheduleList.replaceChildren(fragment);
    return;
  }

  lessonCount.textContent = pluralizeLessons(dayEntries.length);
  if (dayEntries.length === 0) {
    showEmptyState("Занятий нет", "На этот день в расписании нет пар. Можно выбрать другой день или неделю.");
    return;
  }

  const fragment = document.createDocumentFragment();
  dayEntries.forEach((entry) => fragment.append(makeLessonCard(entry)));
  scheduleList.replaceChildren(fragment);
}

function render() {
  const weekIndex = schedule.weeks.indexOf(selectedWeek);
  weekSelect.value = selectedWeek;
  previousWeekButton.disabled = weekIndex <= 0;
  nextWeekButton.disabled = weekIndex >= schedule.weeks.length - 1;
  selectedDateLabel.textContent = dateLabel(addDays(selectedWeek, selectedDay), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  renderDayPicker();
  renderSchedule();
}

function selectToday() {
  const now = new Date();
  selectedWeek = schedule.weeks[nearestWeekIndex(now)];
  selectedDay = dayIndex(now);
  if (selectedDay > 5) selectedDay = 0;
  render();
}

async function loadSchedule() {
  try {
    await loadQuestionPages();
    await loadQuestionCatalog();
    const response = await fetch("./schedule-data.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`Schedule request failed: ${response.status}`);
    const data = await response.json();
    if (data.group !== "4101" || !Array.isArray(data.weeks) || !Array.isArray(data.entries)) {
      throw new Error("Schedule data is missing or invalid.");
    }

    schedule = data;
    const today = new Date();
    selectedWeek = schedule.weeks[nearestWeekIndex(today)];
    selectedDay = dayIndex(today);
    if (selectedDay > 5) selectedDay = 0;

    const options = document.createDocumentFragment();
    schedule.weeks.forEach((week) => {
      const option = document.createElement("option");
      option.value = week;
      option.textContent = weekLabel(week);
      options.append(option);
    });
    weekSelect.replaceChildren(options);
    render();
  } catch (error) {
    console.error("Unable to load schedule.", error);
    lessonCount.textContent = "";
    showEmptyState("Не удалось загрузить расписание", "Обновите страницу. Если ошибка повторится, сообщите администратору.", true);
  }
}

async function loadQuestionCatalog() {
  try {
    const response = await fetch("./materials/question-catalog.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`Question catalog request failed: ${response.status}`);
    const data = await response.json();
    if (data.version !== 2 || typeof data.subjects !== "object" || data.subjects === null) {
      throw new Error("Question catalog is missing or invalid.");
    }
    questionCatalog = data;
  } catch (error) {
    console.error("Unable to load question catalog.", error);
    questionCatalog = null;
  }
}

async function loadQuestionPages() {
  try {
    const response = await fetch("./materials/question-pages.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`Question page index request failed: ${response.status}`);
    const data = await response.json();
    if (data.version !== 1 || typeof data.subjects !== "object" || data.subjects === null) {
      throw new Error("Question page index is missing or invalid.");
    }
    questionPages = data;
  } catch (error) {
    console.error("Unable to load question page index.", error);
    questionPages = null;
  }
}

weekSelect.addEventListener("change", () => {
  selectedWeek = weekSelect.value;
  render();
});

previousWeekButton.addEventListener("click", () => {
  const index = schedule.weeks.indexOf(selectedWeek);
  if (index > 0) {
    selectedWeek = schedule.weeks[index - 1];
    render();
  }
});

nextWeekButton.addEventListener("click", () => {
  const index = schedule.weeks.indexOf(selectedWeek);
  if (index < schedule.weeks.length - 1) {
    selectedWeek = schedule.weeks[index + 1];
    render();
  }
});

todayButton.addEventListener("click", selectToday);
searchInput.addEventListener("input", renderSchedule);
materialsCloseButton.addEventListener("click", () => materialsDialog.close());
materialsDialog.addEventListener("close", () => {
  materialsPreview.removeAttribute("src");
});
materialsDialog.addEventListener("click", (event) => {
  if (event.target === materialsDialog) materialsDialog.close();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    searchInput.focus();
  }
});

loadSchedule();
