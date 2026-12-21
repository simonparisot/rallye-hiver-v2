/**
 * Briques HTML du minitel : échappement et gabarit de page.
 *
 * Règle : toute donnée insérée dans une page passe par `e()` (texte et
 * valeurs d'attributs entre guillemets doubles). Les morceaux de HTML déjà
 * construits sont des chaînes ordinaires, assemblées par les pages ; seules
 * les fonctions de ce module et de pages.ts en produisent.
 */

const ENTITES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/** Échappe une valeur pour du texte HTML ou un attribut entre guillemets. */
export function e(valeur: unknown): string {
  if (valeur === null || valeur === undefined) return '';
  return String(valeur).replace(/[&<>"'`]/g, (c) => ENTITES[c]);
}

/**
 * Une adresse sûre pour un lien : http(s) seulement. Une adresse `javascript:`
 * ou `data:` venue de la base ne doit jamais devenir un lien cliquable.
 */
export function urlSure(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const propre = url.trim();
  return /^https?:\/\//i.test(propre) ? propre : null;
}

/** CSS en ligne : sobre, une colonne, lisible aussi sans lui. */
const CSS = `
body{margin:0 auto;max-width:42em;padding:0.8em;background:#fff;color:#000;font-family:Georgia,"Times New Roman",serif;font-size:100%;line-height:1.45}
a{color:#00e}a:visited{color:#551a8b}
h1{font-size:1.5em;margin:0.6em 0 0.4em}h2{font-size:1.15em;margin:1.2em 0 0.3em}
.nav{padding:0.3em 0;border-bottom:1px solid #000;margin-bottom:0.5em}
.nav form{display:inline;margin:0}
.item{border-top:1px solid #999;padding:0.4em 0 0.6em}
.ok{border:2px solid #060;padding:0.4em;margin:0.6em 0}
.ko{border:2px solid #900;padding:0.4em;margin:0.6em 0}
.presque{border:2px dashed #960;padding:0.4em;margin:0.6em 0}
.info{border:1px solid #000;padding:0.4em;margin:0.6em 0}
.etat{font-weight:bold}
label{display:block;margin:0.4em 0 0.1em}
input[type=text],input[type=email],input[type=password]{font-size:1em;padding:0.2em;width:100%;max-width:22em;box-sizing:border-box}
button{font-size:1em;padding:0.15em 0.6em}
form.inline{display:inline}
.pied{border-top:1px solid #000;margin-top:1.5em;padding-top:0.4em;font-size:0.9em}
`;

export interface OptionsPage {
  titre: string;
  /** Liens de navigation de l'utilisateur connecté (déjà construits). */
  nav?: string;
  /** Lien vers le site principal, en pied de page. */
  sitePrincipal?: string;
}

/** Une page complète, HTML5 simple, sans script ni ressource externe. */
export function page(options: OptionsPage, corps: string): string {
  const pied = options.sitePrincipal
    ? `<p class="pied">Version minimale du Rallye d'Hiver, pour les navigateurs anciens. Version complète : <a href="${e(options.sitePrincipal)}">${e(options.sitePrincipal.replace(/^https?:\/\//, ''))}</a>.</p>`
    : '';
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(options.titre)} - Rallye d'Hiver (minitel)</title>
<style>${CSS}</style>
</head>
<body>
${options.nav ?? ''}
<h1>${e(options.titre)}</h1>
${corps}
${pied}
</body>
</html>
`;
}

/** Champ caché du jeton anti-CSRF. */
export function champCsrf(jeton: string): string {
  return `<input type="hidden" name="csrf" value="${e(jeton)}">`;
}
