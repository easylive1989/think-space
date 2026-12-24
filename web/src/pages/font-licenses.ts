import { t } from "../i18n";
/**
 * The fonts Excalidraw 0.18.1 draws a canvas's own text with (the browser loads them from esm.sh, the site does not
 * hold them). Written by hand, from each font file's own name table and, where that says nothing, its repository:
 * look again when Excalidraw is upgraded.
 */
export interface FontLicense { name: string; license: string; holder: string }

const OFL = "SIL Open Font License 1.1";

export const FONT_LICENSES: FontLicense[] = [
  { name: "Excalifont", license: OFL, holder: "© 2024 Excalidraw" },
  { name: "Virgil", license: OFL, holder: t("pages.fontVirgil") },
  { name: "Xiaolai", license: OFL, holder: t("pages.fontXiaolai") },
  { name: "Nunito", license: OFL, holder: "© 2014 The Nunito Project Authors" },
  { name: "Lilita One", license: OFL, holder: "© 2011 Juan Montoreano" },
  { name: "Comic Shanns", license: "MIT", holder: t("pages.fontComicShanns") },
  { name: "Cascadia Code", license: OFL, holder: "© 2020 Microsoft Corporation" },
  { name: "Liberation Sans", license: OFL, holder: t("pages.fontLiberation") },
  { name: "Assistant", license: OFL, holder: "© 2020 The Assistant Project Authors" },
];
