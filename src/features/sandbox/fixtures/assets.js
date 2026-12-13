// Deterministic local SVG data-URI helpers and local public asset paths.
// Zero external URLs so the sandbox operates 100% offline.

export const makeAvatarDataUri = (initials, bgColor, textColor = '#ffffff') => {
  const safeInitials = String(initials || '?').slice(0, 2).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150" viewBox="0 0 150 150"><rect width="150" height="150" rx="18" fill="${bgColor}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="${textColor}" font-family="system-ui, sans-serif" font-size="56" font-weight="700">${safeInitials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

export const LOCAL_SMILE_ASSETS = {
  happy: '/smiles/jcdragon/48166312_jcdragon.gif',
  ahh: '/smiles/jcdragon/48166348_jcdragonahh.gif',
  cool: '/smiles/jcdragon/48166861_jcdragoncool.gif',
  cry: '/smiles/jcdragon/48166966_jcdragoncry.gif',
  hi: '/smiles/jcdragon/48167400_jcdragonhi.gif',
  hug: '/smiles/jcdragon/48167546_jcdragonhug.gif',
};

export const LOCAL_FORUM_LOGO = '/favicon.jpg';
