// CSS Modules type declaration (Req 41.4). Components read only var(--...) values from these files.
declare module "*.module.css" {
  const classes: { readonly [className: string]: string };
  export default classes;
}
