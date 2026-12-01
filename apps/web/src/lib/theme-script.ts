/** localStorage key for the theme preference ("light" | "dark"; absent = follow the system). */
export const THEME_KEY = 'rh-theme';

/** Runs before paint (inlined in the root layout) so a saved theme never flashes. */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;
