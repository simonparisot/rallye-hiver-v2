import { detacherComptes, attributsADetacher } from '../detacher-comptes-des-equipes';

/*
 * Faux client DynamoDB en mémoire : une table `users`, un Scan paginé (pages
 * de 2), et un UpdateItem qui applique REMOVE et évalue les conditions
 * utilisées par le script.
 */
function fauxDynamo(lignes: Record<string, any>[]) {
  const table = new Map(lignes.map((l) => [l.userId, { ...l }]));
  const envois: any[] = [];
  const conditionVraie = (cond: string, ligne: any, valeurs: Record<string, any>) =>
    cond.split(' AND ').every((c) => {
      if (c === 'attribute_exists(userId)') return !!ligne;
      if (!ligne) return false;
      if (c === 'attribute_not_exists(teamId)') return !('teamId' in ligne);
      if (c === 'attribute_type(teamId, :nul)') return 'teamId' in ligne && ligne.teamId === null;
      if (c === 'teamId = :ancien') return ligne.teamId === valeurs[':ancien'];
      throw new Error(`condition inconnue : ${c}`);
    });

  const client = {
    table,
    envois,
    send: jest.fn(async (commande: any) => {
      const nom = commande.constructor.name;
      const input = commande.input;
      envois.push({ nom, input });
      if (nom === 'ScanCommand') {
        const toutes = [...table.values()].map((l) => ({ ...l }));
        const debut = input.ExclusiveStartKey?.i ?? 0;
        return {
          Items: toutes.slice(debut, debut + 2),
          LastEvaluatedKey: debut + 2 < toutes.length ? { i: debut + 2 } : undefined,
        };
      }
      if (nom === 'UpdateCommand') {
        const ligne: any = table.get(input.Key.userId);
        if (!conditionVraie(input.ConditionExpression, ligne, input.ExpressionAttributeValues ?? {})) {
          const e: any = new Error('condition');
          e.name = 'ConditionalCheckFailedException';
          throw e;
        }
        const noms = input.UpdateExpression.replace(/^REMOVE /, '').split(', ');
        for (const n of noms) delete ligne[input.ExpressionAttributeNames[n]];
        return {};
      }
      throw new Error(`commande inattendue : ${nom}`);
    }),
  };
  return client;
}

const COMPTES = [
  // Équipe 2026, chef.
  { userId: 'u1', email: 'a@x.fr', displayName: 'A', cognitoSub: 's1', createdAt: 'c1', updatedAt: 'm1', teamId: 'equipe-2026', role: 'leader' },
  // Sans équipe, attributs à null (signup).
  { userId: 'u2', email: 'b@x.fr', displayName: 'B', cognitoSub: 's2', createdAt: 'c2', updatedAt: 'm2', teamId: null, role: null },
  // Administrateur, membre d'une équipe.
  { userId: 'u3', email: 'c@x.fr', displayName: 'C', cognitoSub: 's3', createdAt: 'c3', updatedAt: 'm3', teamId: 'equipe-2026', role: 'member', isAdmin: true },
  // Déjà détaché : rien à faire.
  { userId: 'u4', email: 'd@x.fr', displayName: 'D', cognitoSub: 's4', createdAt: 'c4', updatedAt: 'm4' },
  // Attributs hypothétiques d'une autre époque.
  { userId: 'u5', email: 'e@x.fr', displayName: 'E', cognitoSub: 's5', createdAt: 'c5', updatedAt: 'm5', pendingTeamId: 'x', hasPaid: true, teamName: 'T' },
];

const ATTRIBUTS_GARDES = ['userId', 'email', 'displayName', 'cognitoSub', 'createdAt', 'updatedAt', 'isAdmin'];

describe('detacherComptes', () => {
  test('à blanc : compte par attribut, n\'écrit rien, n\'exporte rien', async () => {
    const db = fauxDynamo(COMPTES);
    const exporter = jest.fn(() => 'fichier.json');

    const bilan = await detacherComptes(db, 'users', { appliquer: false, exporter });

    expect(bilan).toMatchObject({ comptes: 5, concernes: 4, modifies: 0, ignores: 0 });
    expect(bilan.parAttribut).toEqual({ teamId: 3, role: 3, pendingTeamId: 1, hasPaid: 1, teamName: 1 });
    expect(exporter).not.toHaveBeenCalled();
    expect(db.envois.every((e) => e.nom === 'ScanCommand')).toBe(true);
  });

  test('appliquer : exporte la table complète AVANT la première écriture, puis retire tous les liens', async () => {
    const db = fauxDynamo(COMPTES);
    const ordre: string[] = [];
    const exporter = jest.fn((comptes: any[]) => {
      ordre.push(`export:${db.envois.filter((e) => e.nom === 'UpdateCommand').length}`);
      expect(comptes).toHaveLength(5);
      expect(comptes.find((c) => c.userId === 'u1').teamId).toBe('equipe-2026');
      return '/tmp/users.json';
    });

    const bilan = await detacherComptes(db, 'users', { appliquer: true, exporter });

    expect(ordre).toEqual(['export:0']);
    expect(bilan).toMatchObject({ comptes: 5, concernes: 4, modifies: 4, ignores: 0, export: '/tmp/users.json' });
    for (const ligne of db.table.values()) {
      expect(attributsADetacher(ligne)).toEqual([]);
    }
    // Rien d'autre n'a bougé.
    for (const avant of COMPTES) {
      const apres = db.table.get(avant.userId)!;
      for (const a of ATTRIBUTS_GARDES) expect(apres[a]).toEqual((avant as any)[a]);
    }
    // Chaque écriture est un REMOVE conditionnel.
    const majs = db.envois.filter((e) => e.nom === 'UpdateCommand');
    expect(majs).toHaveLength(4);
    for (const m of majs) {
      expect(m.input.UpdateExpression).toMatch(/^REMOVE /);
      expect(m.input.ConditionExpression).toMatch(/^attribute_exists\(userId\) AND /);
    }
  });

  test('idempotent : un second passage ne modifie rien et n\'exporte pas', async () => {
    const db = fauxDynamo(COMPTES);
    await detacherComptes(db, 'users', { appliquer: true, exporter: () => 'f' });
    const exporter = jest.fn(() => 'f2');

    const bilan = await detacherComptes(db, 'users', { appliquer: true, exporter });

    expect(bilan).toMatchObject({ concernes: 0, modifies: 0 });
    expect(exporter).not.toHaveBeenCalled();
  });

  test('un compte qui change d\'équipe entre la lecture et l\'écriture n\'est pas touché', async () => {
    const db = fauxDynamo(COMPTES);
    const exporter = () => {
      // Pendant l'export, u1 rejoint une équipe 2027.
      db.table.get('u1')!.teamId = 'equipe-2027';
      return 'f';
    };

    const bilan = await detacherComptes(db, 'users', { appliquer: true, exporter });

    expect(bilan).toMatchObject({ modifies: 3, ignores: 1 });
    expect(db.table.get('u1')).toMatchObject({ teamId: 'equipe-2027', role: 'leader' });
  });

  test('ne lit aucune autre table que users (indépendant de la table des équipes)', async () => {
    const db = fauxDynamo(COMPTES);
    await detacherComptes(db, 'users', { appliquer: true, exporter: () => 'f' });
    expect(new Set(db.envois.map((e) => e.input.TableName))).toEqual(new Set(['users']));
  });
});
