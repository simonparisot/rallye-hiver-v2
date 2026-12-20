/*
 * Rattrapage minimal pour les navigateurs anciens (Chrome < 126, Safari < 18,
 * par exemple sous macOS 10.14). À importer EN PREMIER dans index.tsx, avant
 * tout module qui charge react-pdf / pdf.js.
 *
 * pdf.js 5 appelle, côté page, Promise.withResolvers (Chrome 119, Safari 17.4)
 * et URL.parse (Chrome 126, Safari 18) sans vérifier qu'elles existent : sans
 * elles, aucun PDF ne s'affiche. Chaque rattrapage est conditionnel et ne
 * touche à rien quand le navigateur fournit déjà la fonction.
 */

type Resolveurs<T> = {
  promise: Promise<T>;
  resolve: (valeur: T | PromiseLike<T>) => void;
  reject: (raison?: unknown) => void;
};

const PromiseEtendue = Promise as PromiseConstructor & {
  withResolvers?: <T>() => Resolveurs<T>;
};
const URLEtendue = URL as typeof URL & {
  parse?: (url: string | URL, base?: string | URL) => URL | null;
};

/*
 * Vrai si le navigateur manquait de ce qu'il faut à pdf.js 5, AVANT tout
 * rattrapage. Sert à choisir le worker « legacy » de pdf.js, dont le contexte
 * n'hérite pas des rattrapages de la page.
 */
export const navigateurAncien =
  typeof PromiseEtendue.withResolvers !== 'function' ||
  typeof URLEtendue.parse !== 'function';

if (typeof PromiseEtendue.withResolvers !== 'function') {
  Object.defineProperty(Promise, 'withResolvers', {
    configurable: true,
    writable: true,
    value: function withResolvers<T>(this: PromiseConstructor): Resolveurs<T> {
      let resolve!: Resolveurs<T>['resolve'];
      let reject!: Resolveurs<T>['reject'];
      const promise = new this<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
  });
}

if (typeof URLEtendue.parse !== 'function') {
  Object.defineProperty(URL, 'parse', {
    configurable: true,
    writable: true,
    value: function parse(url: string | URL, base?: string | URL): URL | null {
      try {
        return new URL(url, base);
      } catch {
        return null;
      }
    },
  });
}
