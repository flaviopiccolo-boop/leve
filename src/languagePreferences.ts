import { languageFeatures, type LanguageFeature, type LanguageOptions } from './language';

const LANGUAGE_KEY = 'leve.language-projects.v1';
export type LanguagePreference = { path: string; options: LanguageOptions };
export const defaultLanguageOptions: LanguageOptions = { python: false, typescript: false, javascript: false, eslint: false };
const featureKeys = Object.keys(languageFeatures) as LanguageFeature[];
export function loadLanguageProjects(): LanguagePreference[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(LANGUAGE_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.flatMap(item => {
      if (typeof item === 'string') return [{ path: item, options: { python: true, typescript: true, javascript: true, eslint: true } }];
      if (!item || typeof item.path !== 'string' || !item.options) return [];
      const options = { ...defaultLanguageOptions };
      for (const feature of featureKeys) options[feature] = item.options[feature] === true;
      return [{ path: item.path, options }];
    });
  } catch { return []; }
}

export function saveLanguageProjects(projects: LanguagePreference[]) {
  try { localStorage.setItem(LANGUAGE_KEY, JSON.stringify(projects)); } catch { /* The setting still works for this session. */ }
}
