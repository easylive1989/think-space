/** the packages the site is built from, collected as it is built (vite-licenses.ts) */
declare module "virtual:licenses" {
  const list: import("../vite-licenses").PackageLicense[];
  export default list;
}
