// Rattrapages conditionnels pour navigateurs anciens (pdf.js 5).

export {};

type ModulePolyfills = typeof import('./polyfills');

const P = Promise as any;
const U = URL as any;
const descripteurWR = Object.getOwnPropertyDescriptor(Promise, 'withResolvers');
const descripteurParse = Object.getOwnPropertyDescriptor(URL, 'parse');

const charger = (): ModulePolyfills => {
  let mod!: ModulePolyfills;
  jest.isolateModules(() => {
    mod = require('./polyfills');
  });
  return mod;
};

const restaurer = () => {
  delete P.withResolvers;
  delete U.parse;
  if (descripteurWR) Object.defineProperty(Promise, 'withResolvers', descripteurWR);
  if (descripteurParse) Object.defineProperty(URL, 'parse', descripteurParse);
};

afterEach(restaurer);

describe('polyfills — navigateur récent', () => {
  it("ne remplace rien quand les fonctions existent déjà", () => {
    const wr = function natif() {};
    const parse = function natif() {};
    Object.defineProperty(Promise, 'withResolvers', { value: wr, configurable: true, writable: true });
    Object.defineProperty(URL, 'parse', { value: parse, configurable: true, writable: true });

    const { navigateurAncien } = charger();

    expect(navigateurAncien).toBe(false);
    expect(P.withResolvers).toBe(wr);
    expect(U.parse).toBe(parse);
  });
});

describe('polyfills — navigateur ancien', () => {
  beforeEach(() => {
    delete P.withResolvers;
    delete U.parse;
  });

  it('signale le navigateur ancien et ajoute Promise.withResolvers', async () => {
    const { navigateurAncien } = charger();
    expect(navigateurAncien).toBe(true);
    expect(typeof P.withResolvers).toBe('function');
    expect(Object.keys(Promise)).not.toContain('withResolvers');

    const ok = P.withResolvers();
    expect(ok.promise).toBeInstanceOf(Promise);
    ok.resolve(42);
    await expect(ok.promise).resolves.toBe(42);

    const ko = P.withResolvers();
    ko.reject(new Error('non'));
    await expect(ko.promise).rejects.toThrow('non');
  });

  it('construit avec this (sous-classe de Promise)', () => {
    charger();
    class MaPromesse<T> extends Promise<T> {}
    const { promise } = P.withResolvers.call(MaPromesse);
    expect(promise).toBeInstanceOf(MaPromesse);
  });

  it('ajoute URL.parse, qui rend null au lieu de lever', () => {
    charger();
    expect(U.parse('https://exemple.fr/a.pdf').href).toBe('https://exemple.fr/a.pdf');
    expect(U.parse('b.pdf', 'https://exemple.fr/x/').href).toBe('https://exemple.fr/x/b.pdf');
    expect(U.parse('pas une url')).toBeNull();
  });

  it("est ancien dès qu'une seule des deux fonctions manque", () => {
    Object.defineProperty(Promise, 'withResolvers', { value: () => {}, configurable: true, writable: true });
    const { navigateurAncien } = charger();
    expect(navigateurAncien).toBe(true);
    expect(typeof U.parse).toBe('function');
  });
});
