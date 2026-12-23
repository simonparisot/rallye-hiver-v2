import * as fs from 'fs';
import * as path from 'path';
import { resumeRequete, resumeErreur } from '../journal';

const MOT_DE_PASSE = 'MotDePasseSecret-42!';
const JETON = 'eyJhbGciOiJSUzI1NiJ9.jeton-de-test.signature';
const REFRESH = 'refresh-jeton-de-test';

const evenement = {
  resource: '/auth/login',
  path: '/auth/login',
  httpMethod: 'POST',
  headers: { Authorization: `Bearer ${JETON}`, 'Content-Type': 'application/json' },
  multiValueHeaders: { Authorization: [`Bearer ${JETON}`] },
  queryStringParameters: { token: JETON },
  body: JSON.stringify({ email: 'joueur@example.com', password: MOT_DE_PASSE, refreshToken: REFRESH }),
  requestContext: {
    requestId: 'req-123',
    identity: { sourceIp: '203.0.113.7' },
    authorizer: { userId: 'user-1', email: 'joueur@example.com' },
  },
};

describe('resumeRequete', () => {
  test('ne garde que méthode, ressource, requestId, userId et IP', () => {
    expect(resumeRequete(evenement)).toEqual({
      methode: 'POST',
      ressource: '/auth/login',
      requestId: 'req-123',
      userId: 'user-1',
      ip: '203.0.113.7',
    });
  });

  test('ni le mot de passe du corps ni le jeton des en-têtes ne fuient', () => {
    const texte = JSON.stringify(resumeRequete(evenement));
    expect(texte).not.toContain(MOT_DE_PASSE);
    expect(texte).not.toContain(JETON);
    expect(texte).not.toContain(REFRESH);
    expect(texte).not.toMatch(/password|Bearer|authorization|body|headers/i);
  });

  test('événement vide ou sans authorizer : pas d\'exception', () => {
    expect(resumeRequete(undefined)).toEqual({});
    expect(resumeRequete({ httpMethod: 'GET', path: '/x' })).toEqual({ methode: 'GET', ressource: '/x' });
  });
});

describe('resumeErreur', () => {
  test('nom, message et code HTTP AWS, rien de ce que l\'erreur embarque', () => {
    const err: any = new Error('Incorrect username or password.');
    err.name = 'NotAuthorizedException';
    err.$metadata = { httpStatusCode: 400, requestId: 'x' };
    err.$response = { body: JSON.stringify({ password: MOT_DE_PASSE }) };
    err.config = { headers: { Authorization: `Bearer ${JETON}` } };
    const resume = resumeErreur(err);
    expect(resume).toEqual({ name: 'NotAuthorizedException', message: 'Incorrect username or password.', httpStatusCode: 400 });
    const texte = JSON.stringify(resume);
    expect(texte).not.toContain(MOT_DE_PASSE);
    expect(texte).not.toContain(JETON);
  });

  test('valeurs qui ne sont pas des erreurs', () => {
    expect(resumeErreur(undefined)).toEqual({});
    expect(resumeErreur('boum')).toEqual({ message: 'boum' });
  });
});

/**
 * Garde-fou : aucun appel console.* du backend ne doit journaliser
 * l'événement brut, son corps, ses en-têtes ou le jeton de l'authorizer.
 */
describe('garde-fou : pas de journal d\'événement brut', () => {
  const RACINE = path.resolve(__dirname, '../..');
  const INTERDITS = ['JSON.stringify(event', 'event.body', 'event.headers', 'authorizationToken'];

  function fichiers(dossier: string): string[] {
    return fs.readdirSync(dossier, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dossier, e.name);
      if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : fichiers(p);
      return /\.(ts|js)$/.test(e.name) ? [p] : [];
    });
  }

  /** Texte de chaque appel console.*( … ), parenthèses équilibrées. */
  function appelsConsole(source: string): { ligne: number; texte: string }[] {
    const appels: { ligne: number; texte: string }[] = [];
    const re = /console\.(log|error|warn|info|debug|trace)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source))) {
      let profondeur = 1;
      let i = m.index + m[0].length;
      while (i < source.length && profondeur > 0) {
        if (source[i] === '(') profondeur++;
        else if (source[i] === ')') profondeur--;
        i++;
      }
      appels.push({ ligne: source.slice(0, m.index).split('\n').length, texte: source.slice(m.index, i) });
    }
    return appels;
  }

  test('le détecteur repère bien un journal interdit', () => {
    const exemple = "console.log(\n  'Login event:',\n  JSON.stringify(event, null, 2)\n);";
    const [appel] = appelsConsole(exemple);
    expect(INTERDITS.some((x) => appel.texte.includes(x))).toBe(true);
  });

  test('aucun console.* de src/ ne journalise event, son corps, ses en-têtes ou authorizationToken', () => {
    const fautes: string[] = [];
    for (const f of fichiers(RACINE)) {
      for (const appel of appelsConsole(fs.readFileSync(f, 'utf8'))) {
        const motif = INTERDITS.find((x) => appel.texte.includes(x));
        if (motif) fautes.push(`${path.relative(RACINE, f)}:${appel.ligne} (${motif})`);
      }
    }
    expect(fautes).toEqual([]);
  });
});
