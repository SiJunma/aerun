import { LOCAL_SMILE_ASSETS } from './assets';

export const DEFAULT_SMILE_GROUPS = [
  {
    id: 'sbx-smiles-dragon',
    name: { en: 'Dragon Stickers', ru: 'Дракончики' },
    items: [
      { id: 'sm-1', code: ':dragon:', url: LOCAL_SMILE_ASSETS.happy, image_url: LOCAL_SMILE_ASSETS.happy },
      { id: 'sm-2', code: ':ahh:', url: LOCAL_SMILE_ASSETS.ahh, image_url: LOCAL_SMILE_ASSETS.ahh },
      { id: 'sm-3', code: ':cool:', url: LOCAL_SMILE_ASSETS.cool, image_url: LOCAL_SMILE_ASSETS.cool },
      { id: 'sm-4', code: ':cry:', url: LOCAL_SMILE_ASSETS.cry, image_url: LOCAL_SMILE_ASSETS.cry },
      { id: 'sm-5', code: ':hi:', url: LOCAL_SMILE_ASSETS.hi, image_url: LOCAL_SMILE_ASSETS.hi },
      { id: 'sm-6', code: ':hug:', url: LOCAL_SMILE_ASSETS.hug, image_url: LOCAL_SMILE_ASSETS.hug },
    ],
  },
];

export const SMILES_MAP = DEFAULT_SMILE_GROUPS.reduce((acc, grp) => {
  for (const item of grp.items) {
    acc[item.code] = item.url;
  }
  return acc;
}, {});
