/**
 * Копирует ссылку в буфер обмена. Нативное меню "Поделиться" здесь
 * намеренно не вызывается: на десктопе navigator.share() открывает
 * системный диалог (Windows "Share link"), кнопка копирования в котором
 * ссылку на пост не копирует, — а клик по дате поста должен просто
 * копировать ссылку.
 *
 * @param {Object} options
 * @param {string} options.url Абсолютная ссылка
 * @param {Function} [options.onCopied] Callback при успешном копировании в буфер
 * @param {Function} [options.onError] Callback при ошибке
 */
export async function copyLink({ url, onCopied, onError }) {
  const link = url || window.location.href;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(link);
    } else {
      // Резервный метод для устаревших вебвью
      const textArea = document.createElement('textarea');
      textArea.value = link;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    }
    onCopied?.();
    return { copied: true };
  } catch (err) {
    console.error('[copyLink] Clipboard copy failed:', err);
    onError?.(err);
    return { error: err };
  }
}
