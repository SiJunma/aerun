// Живое превью админского кода (CSS/JS/HTML): кнопка «Применить» в редакторе
// публикует значение сюда, и клиент применяет его поверх сохранённого — без
// сохранения и перезагрузки, — чтобы стили можно было проверять на лету.
// Публикация пустого значения СБРАСЫВАЕТ превью (клиент возвращается к
// сохранённому коду). Состояние живёт в localStorage (origin‑scoped ключ),
// поэтому переживает навигацию и расходится по всем открытым вкладкам:
// своя вкладка ловит событие, остальные — BroadcastChannel + storage.
//
// Цель (target) — строковый ключ поверхности:
//   design:css | design:js | design:header | design:footer
//     превью редактируемой карточки; значение — {value, owner}, где owner —
//     identity карточки (custom id / default key), чтобы превью одной
//     карточки не применилось поверх другой.
//   settings:header | settings:footer — поверхность 1 (настройки по умолчанию).
//   gate:<page>:css | gate:<page>:js | gate:<page>:html — страницы входа.
import { useEffect, useState } from 'react';

export const CODE_PREVIEW_STORAGE_KEY = 'aerun:code-preview';
export const CODE_PREVIEW_EVENT = 'aerun:code-preview-changed';
const CHANNEL_NAME = 'aerun:code-preview';

let channel = null;
function getChannel() {
  if (channel) return channel;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL_NAME);
    }
  } catch {
    channel = null;
  }
  return channel;
}

let accountUID = null;

// AuthProvider invokes this before publishing the new identity, including
// auth-store clears and changes from another tab. A cold reload may keep
// previews only for the same authenticated owner.
export function syncPreviewAccount(uid) {
  const next = uid || null;
  const changed = next !== accountUID;
  accountUID = next;
  try {
    const raw = localStorage.getItem(CODE_PREVIEW_STORAGE_KEY);
    if (raw && (!next || JSON.parse(raw)?.uid !== next)) writeStore({});
  } catch {
    writeStore({});
  }
  if (changed) notify(null);
}

function readStore() {
  if (!accountUID) return {};
  try {
    const raw = localStorage.getItem(CODE_PREVIEW_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed?.uid === accountUID && parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
  } catch {
    return {};
  }
}

function writeStore(store) {
  try {
    if (Object.keys(store).length === 0) {
      localStorage.removeItem(CODE_PREVIEW_STORAGE_KEY);
    } else {
      localStorage.setItem(CODE_PREVIEW_STORAGE_KEY, JSON.stringify({ uid: accountUID, entries: store }));
    }
  } catch {
    // Storage недоступен — событие и канал ниже всё равно разлетятся.
  }
}

function notify(target) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CODE_PREVIEW_EVENT, { detail: { target } }));
  }
  try {
    getChannel()?.postMessage({ target });
  } catch {
    // Канал закрыт/недоступен — storage-событие в других вкладках подхватит.
  }
}

const asEntry = (raw) => {
  if (typeof raw === 'string') return raw === '' ? null : { value: raw };
  if (raw && typeof raw === 'object' && typeof raw.value === 'string' && raw.value !== '') return raw;
  return null;
};

/** Текущее превью по цели (или null, если его нет). */
export function readCodePreview(target) {
  if (!target) return null;
  return asEntry(readStore()[target]);
}

/**
 * Опубликовать превью. Пустое значение = сброс. `owner` (identity карточки)
 * для design-целей обязателен для применения на клиенте.
 */
export function publishCodePreview(target, value, owner = null) {
  if (!target || !accountUID) return;
  const store = readStore();
  if (value) {
    store[target] = owner ? { value, owner } : { value };
  } else {
    delete store[target];
  }
  writeStore(store);
  notify(target);
}

/** Сбросить превью по цели. */
export function clearCodePreview(target) {
  publishCodePreview(target, '');
}

/**
 * Сбросить ВСЕ превью одним махом. Вызывается при разлогине: превью —
 * админский инструмент, и после конца сессии его JS/CSS не должен
 * применяться гостю в этом же браузере. Уведомление без target
 * синхронизирует подписчиков всех целей во всех вкладках.
 */
export function clearAllCodePreviews() {
  writeStore({});
  notify(null);
}

/**
 * Подписка на превью цели: возвращает entry {value, owner?} или null.
 * Своя вкладка — событие; другие вкладки — BroadcastChannel и storage
 * (storage — запасной путь: событие не долетает до вкладки-отправителя,
 * поэтому в своей вкладке всегда сначала работает событие).
 */
export function useCodePreview(target) {
  const [, bump] = useState(0);

  useEffect(() => {
    if (!target) return undefined;
    const sync = () => bump((n) => n + 1);

    const onEvent = (event) => {
      if (!event?.detail?.target || event.detail.target === target) sync();
    };
    const onStorage = (event) => {
      if (!event.key || event.key === CODE_PREVIEW_STORAGE_KEY) sync();
    };
    const chan = getChannel();
    const onChannel = (event) => {
      if (!event?.data?.target || event.data.target === target) sync();
    };

    window.addEventListener(CODE_PREVIEW_EVENT, onEvent);
    window.addEventListener('storage', onStorage);
    chan?.addEventListener?.('message', onChannel);
    return () => {
      window.removeEventListener(CODE_PREVIEW_EVENT, onEvent);
      window.removeEventListener('storage', onStorage);
      chan?.removeEventListener?.('message', onChannel);
    };
  }, [target]);

  // Читаем стор при рендере (как getSnapshot у useSyncExternalStore): смена
  // target пересчитывает значение без setState в эффекте.
  return target ? readCodePreview(target) : null;
}

/**
 * Применить превью, если его owner совпадает с ожидаемым identity карточки
 * (или превью без owner — settings/gate цели). Возвращает value или null.
 */
export function previewValueFor(entry, owner) {
  if (!entry || typeof entry.value !== 'string') return null;
  if (entry.owner != null && owner != null && entry.owner !== owner) return null;
  if (entry.owner != null && owner == null) return null;
  return entry.value;
}
