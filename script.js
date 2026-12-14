const CITIES = ["Москва", "Санкт-Петербург", "Новосибирск", "Екатеринбург", "Казань", "Нижний Новгород"];
const DAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const $ = (id) => document.getElementById(id);

let offset = null;   // сдвиг часового пояса города в секундах
let lastRequest = 0; // чтобы старый ответ не перезаписал новый

// Время в часовом поясе города: читать только через getUTC*
const cityDate = (unix) => new Date((unix + offset) * 1000);
const hhmm = (d) => d.toISOString().slice(11, 16);
const degrees = (t) => `${Math.round(t) > 0 ? "+" : ""}${Math.round(t)}°`;

// Коды погоды WMO, которые возвращает Open-Meteo
const WEATHER = {
  0: "Ясно", 1: "Преимущественно ясно", 2: "Переменная облачность", 3: "Пасмурно",
  45: "Туман", 48: "Изморозь", 51: "Слабая морось", 53: "Морось", 55: "Сильная морось",
  56: "Ледяная морось", 57: "Сильная ледяная морось", 61: "Небольшой дождь", 63: "Дождь",
  65: "Сильный дождь", 66: "Ледяной дождь", 67: "Сильный ледяной дождь", 71: "Небольшой снег",
  73: "Снег", 75: "Сильный снег", 77: "Снежная крупа", 80: "Небольшой ливень", 81: "Ливень",
  82: "Сильный ливень", 85: "Снегопад", 86: "Сильный снегопад", 95: "Гроза",
  96: "Гроза с градом", 99: "Сильная гроза с градом",
};

// У Open-Meteo нет картинок, поэтому рисуем значки сами (SVG)
function iconUrl(code, isDay) {
  const color = isDay ? "#ee6e4c" : "#8a9bb8";
  const sun = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
  const cloud = '<path d="M16 48a11 11 0 0 1 1-22 15 15 0 0 1 28 3 10 10 0 0 1 2 19z" fill="#e4e4e4"/>';
  const marks = (sign, fill) => `<text x="32" y="62" font-size="16" text-anchor="middle" fill="${fill}">${sign}</text>`;
  let body;
  if (code <= 1) body = sun(32, 32, 18);
  else if (code === 2) body = sun(42, 24, 15) + cloud;
  else if (code <= 48) body = cloud;
  else if (code >= 95) body = cloud + marks("ϟ ϟ", "#d99a00");
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) body = cloud + marks("* * *", "#5b8fc7");
  else body = cloud + marks("/ / /", "#3d7ebd");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

async function getJson(url, params) {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`);
  if (!res.ok) throw new Error("Сервис погоды недоступен. Попробуйте позже.");
  return res.json();
}

// Шаг 1: геокодинг (название -> координаты)
async function findCity(name) {
  const data = await getJson("https://geocoding-api.open-meteo.com/v1/search", { name, count: 1, language: "ru" });
  if (!data.results) throw new Error("Город не найден. Проверьте название.");
  return data.results[0];
}

// Шаг 2: прогноз по координатам
function getForecast({ latitude, longitude }) {
  return getJson("https://api.open-meteo.com/v1/forecast", {
    latitude, longitude,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,cloud_cover,pressure_msl,wind_speed_10m,wind_gusts_10m,visibility,precipitation_probability",
    hourly: "temperature_2m,weather_code,is_day",
    wind_speed_unit: "ms", timezone: "auto", timeformat: "unixtime", forecast_days: 6,
  });
}

async function loadWeather(city) {
  const request = ++lastRequest;
  $("status").textContent = "Загрузка…";
  try {
    const place = await findCity(city);
    const data = await getForecast(place);
    if (request !== lastRequest) return;
    render(place, data);
    $("status").textContent = "";
    localStorage.setItem("city", city);
  } catch (error) {
    if (request !== lastRequest) return;
    $("status").textContent = error instanceof TypeError ? "Нет соединения с интернетом." : error.message;
  }
}

function render(place, { utc_offset_seconds, current: now, hourly }) {
  offset = utc_offset_seconds;
  const text = WEATHER[now.weather_code];
  const show = (value, unit) => (value == null ? "—" : `${value} ${unit}`);

  $("name").textContent = `${place.name} (${place.country_code})`;
  $("updated").textContent = `Данные на ${hhmm(cityDate(now.time))}`;
  $("temp").textContent = degrees(now.temperature_2m);
  $("icon").src = iconUrl(now.weather_code, now.is_day);
  $("icon").alt = text;
  $("icon").hidden = false;
  $("desc").textContent = `${text}, ощущается как ${degrees(now.apparent_temperature)}`;

  // Порядок: слева и справа по очереди, как в макете
  const details = [
    ["Скорость ветра", show(now.wind_speed_10m, "м/с")], ["Облачность", show(now.cloud_cover, "%")],
    ["Порывы ветра", show(now.wind_gusts_10m, "м/с")], ["Видимость", show(now.visibility, "m")],
    ["Влажность", show(now.relative_humidity_2m, "%")], ["Давление", show(Math.round(now.pressure_msl), "hPa")],
    ["Вероятность осадков", show(now.precipitation_probability, "%")],
  ];
  $("details").innerHTML = details.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");

  // Из почасовых данных берём каждый третий час, начиная с текущего времени (5 дней)
  $("hours").innerHTML = hourly.time
    .map((time, i) => ({ time, i, date: cityDate(time) }))
    .filter(({ time, date }) => time > now.time - 3 * 3600 && date.getUTCHours() % 3 === 0)
    .slice(0, 40)
    .map(({ i, date }) => {
      const code = hourly.weather_code[i];
      return `<article class="hour ${date.getUTCHours() === 0 ? "midnight" : ""}">
        <div><img src="${iconUrl(code, hourly.is_day[i])}" alt="${WEATHER[code]}">${degrees(hourly.temperature_2m[i])}</div>
        <time>${hhmm(date)} ${DAYS[date.getUTCDay()]}</time></article>`;
    }).join("");
  $("hours").scrollLeft = 0;
  tick();
}

function tick() {
  if (offset === null) return;
  const d = cityDate(Math.floor(Date.now() / 1000));
  $("time").textContent = `${DAYS[d.getUTCDay()]}, ${hhmm(d)}`;
}

CITIES.forEach((city) => {
  const button = document.createElement("button");
  button.textContent = city;
  button.onclick = () => loadWeather(city);
  $("cities").append(button);
});

document.querySelectorAll("[data-scroll]").forEach((button) => {
  button.onclick = () => $(button.dataset.scroll).scrollBy({ left: button.dataset.dir * 184 });
});

$("form").onsubmit = (event) => {
  event.preventDefault();
  const city = $("city").value.trim();
  if (city) loadWeather(city);
};

setInterval(tick, 1000);
loadWeather(localStorage.getItem("city") || "Москва");
