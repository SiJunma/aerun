// Human timezone picker options: "(UTC+02:00) Киев (Europe/Kyiv)",
// sorted by the offset in effect today — never the raw IANA list in
// alphabetical order, which starts at Africa/Abidjan and tells the
// admin nothing about the numbers they are choosing between. The
// stored value stays the IANA name; only the label is humanised.
// Offsets move with DST, so labels are computed for the current date
// and rebuilt on every render of the picker, not cached at module load.

const FALLBACK_ZONES = [
  'UTC', 'Europe/Kyiv', 'Europe/Moscow', 'America/Toronto',
  'America/New_York', 'Europe/London', 'Europe/Berlin',
];

// City names for the zones this forum's members actually pick, in
// Russian; every other zone falls back to its IANA city segment
// (underscores become spaces), which is still a city, not a path.
const CITY_RU = {
  Kyiv: 'Киев', Kiev: 'Киев', Moscow: 'Москва', Minsk: 'Минск',
  Warsaw: 'Варшава', Berlin: 'Берлин', London: 'Лондон', Paris: 'Париж',
  Madrid: 'Мадрид', Rome: 'Рим', Vienna: 'Вена', Prague: 'Прага',
  Budapest: 'Будапешт', Bucharest: 'Бухарест', Sofia: 'София',
  Athens: 'Афины', Istanbul: 'Стамбул', Helsinki: 'Хельсинки',
  Stockholm: 'Стокгольм', Oslo: 'Осло', Copenhagen: 'Копенгаген',
  Amsterdam: 'Амстердам', Brussels: 'Брюссель', Zurich: 'Цюрих',
  Lisbon: 'Лиссабон', Dublin: 'Дублин', Riga: 'Рига', Vilnius: 'Вильнюс',
  Tallinn: 'Таллин', Chisinau: 'Кишинёв', Tbilisi: 'Тбилиси',
  Yerevan: 'Ереван', Baku: 'Баку', Almaty: 'Алматы', Tashkent: 'Ташкент',
  Bishkek: 'Бишкек', Dushanbe: 'Душанбе', Ashgabat: 'Ашхабад',
  Yekaterinburg: 'Екатеринбург', Novosibirsk: 'Новосибирск',
  Krasnoyarsk: 'Красноярск', Irkutsk: 'Иркутск', Yakutsk: 'Якутск',
  Vladivostok: 'Владивосток', Magadan: 'Магадан', Kamchatka: 'Камчатка',
  Kaliningrad: 'Калининград', Samara: 'Самара', Volgograd: 'Волгоград',
  Saratov: 'Саратов', Omsk: 'Омск', Barnaul: 'Барнаул', Tomsk: 'Томск',
  Novokuznetsk: 'Новокузнецк', Toronto: 'Торонто', 'New York': 'Нью-Йорк',
  Chicago: 'Чикаго', Denver: 'Денвер', 'Los Angeles': 'Лос-Анджелес',
  Vancouver: 'Ванкувер', Winnipeg: 'Виннипег', Edmonton: 'Эдмонтон',
  Halifax: 'Галифакс', Anchorage: 'Анкоридж', Phoenix: 'Финикс',
  'Mexico City': 'Мехико', 'Sao Paulo': 'Сан-Паулу',
  'Buenos Aires': 'Буэнос-Айрес', Santiago: 'Сантьяго', Lima: 'Лима',
  Bogota: 'Богота', Havana: 'Гавана', Dubai: 'Дубай',
  Jerusalem: 'Иерусалим', Tehran: 'Тегеран', Kabul: 'Кабул',
  Karachi: 'Карачи', Kolkata: 'Калькутта', Dhaka: 'Дакка',
  Bangkok: 'Бангкок', 'Ho Chi Minh': 'Хошимин', Nuuk: 'Нуук', Singapore: 'Сингапур', 'Hong Kong': 'Гонконг',
  Shanghai: 'Шанхай', Taipei: 'Тайбэй', Tokyo: 'Токио', Seoul: 'Сеул',
  Sydney: 'Сидней', Melbourne: 'Мельбурн', Perth: 'Перт',
  Auckland: 'Окленд', Cairo: 'Каир', Johannesburg: 'Йоханнесбург',
  Lagos: 'Лагос', Nairobi: 'Найроби', Casablanca: 'Касабланка',
  Algiers: 'Алжир', Tunis: 'Тунис', Reykjavik: 'Рейкьявик',
};

// The platform list still carries pre-rename spellings (Europe/Kiev);
// the stored forum value and the city label use the modern name, so
// the option value must too or the select renders blank for it.
const MODERN_ZONE_NAMES = {
  'Europe/Kiev': 'Europe/Kyiv',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'America/Godthab': 'America/Nuuk',
};

export const supportedTimeZones = () => {
  try {
    const zones = Intl.supportedValuesOf('timeZone')
      .map((zone) => MODERN_ZONE_NAMES[zone] || zone);
    const unique = [...new Set(zones)];
    return unique.includes('UTC') ? unique : ['UTC', ...unique];
  } catch {
    return [...FALLBACK_ZONES];
  }
};

// Offset in minutes east of UTC for `zone` at `date`, read from the
// platform's own longOffset rendering ("GMT+02:00"). Null when the
// zone is unknown to the platform.
export const timeZoneOffsetMinutes = (zone, date = new Date()) => {
  if (zone === 'UTC') return 0;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'longOffset',
    }).formatToParts(date);
    const name = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    const match = name.match(/^GMT([+-])(\d{2}):(\d{2})$/);
    if (!match) return name === 'GMT' ? 0 : null;
    const minutes = Number(match[2]) * 60 + Number(match[3]);
    return match[1] === '-' ? -minutes : minutes;
  } catch {
    return null;
  }
};

export const formatUtcOffset = (minutes) => {
  if (minutes === null || minutes === undefined) return 'UTC';
  const sign = minutes < 0 ? '−' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hh}:${mm}`;
};

export const timeZoneCity = (zone, lang) => {
  if (zone === 'UTC') return 'UTC';
  const city = zone.split('/').pop().replace(/_/g, ' ');
  return lang === 'ru' ? (CITY_RU[city] || city) : city;
};

// "(UTC+02:00) Киев (Europe/Kyiv)" — numbers first, city second, the
// exact IANA name kept for disambiguation.
export const timeZoneLabel = (zone, lang, date = new Date()) => {
  if (zone === 'UTC') return '(UTC+00:00) UTC';
  const offset = formatUtcOffset(timeZoneOffsetMinutes(zone, date));
  return `(${offset}) ${timeZoneCity(zone, lang)} (${zone})`;
};

// CustomSelect options grouped by current offset, groups and cities
// sorted ascending, so the list reads like a clock dial from UTC−12
// to UTC+14. A stored value the platform does not list (hand-typed
// backup zone) is kept as its own first option instead of vanishing.
export const timeZoneOptions = (lang, currentValue, date = new Date()) => {
  const zones = supportedTimeZones();
  const entries = zones.map((zone) => ({
    zone,
    offset: timeZoneOffsetMinutes(zone, date),
    city: timeZoneCity(zone, lang),
  }));
  entries.sort((a, b) => (
    (a.offset ?? 0) - (b.offset ?? 0) || a.city.localeCompare(b.city)
  ));

  const groups = [];
  for (const entry of entries) {
    const groupLabel = `(${formatUtcOffset(entry.offset)})`;
    let group = groups[groups.length - 1];
    if (!group || group.label !== groupLabel) {
      group = { group: true, label: groupLabel, options: [] };
      groups.push(group);
    }
    group.options.push({
      value: entry.zone,
      label: timeZoneLabel(entry.zone, lang, date),
    });
  }

  if (currentValue && !zones.includes(currentValue)) {
    groups.unshift({
      group: true,
      label: `(${formatUtcOffset(timeZoneOffsetMinutes(currentValue, date))})`,
      options: [{ value: currentValue, label: timeZoneLabel(currentValue, lang, date) }],
    });
  }
  return groups;
};
