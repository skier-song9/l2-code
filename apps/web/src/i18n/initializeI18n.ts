import { initializeGT } from "gt-react";

import { SUPPORTED_LOCALES } from "./locales";
import { catalogOf, REWORDED_ENGLISH, rewordCatalog, SOURCE_ENGLISH } from "./sessionWording";

async function loadTranslations(locale: string): Promise<unknown> {
  if (locale === SOURCE_ENGLISH) return {};
  if (locale === REWORDED_ENGLISH) {
    return rewordCatalog((await import("./translations/en.json")).default, "en");
  }
  if (locale === "ko") return rewordCatalog((await import("./translations/ko.json")).default, "ko");
  const module: { default: unknown } = await import(`./translations/${locale}.json`);
  return module.default;
}

/** Sets up GT's singletons. `<I18nProvider>` names the locale and GT loads its catalog. */
export function initializeI18n(): void {
  initializeGT({
    defaultLocale: SOURCE_ENGLISH,
    locales: SUPPORTED_LOCALES.map(catalogOf),
    loadTranslations,
  });
}
