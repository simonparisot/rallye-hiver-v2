/**
 * Les mots du jeu, côté serveur, pour le minitel.
 *
 * Copie de frontend/src/editions/vocabulaire.ts (vocabulaire neutre) et du
 * champ `vocabulaire` de frontend/src/editions/2027.ts (thème officiel). Le
 * vocabulaire officiel trahit le thème : il ne s'affiche que si
 * `themeOfficielDebloque` (utils/gamePhase) le permet pour l'équipe, comme sur
 * le site principal. À tenir aligné avec le frontend si l'un change.
 */

export interface Nom {
  singulier: string;
  pluriel: string;
  Singulier: string;
  Pluriel: string;
  un: string;
  le: string;
  les: string;
  feminin: boolean;
}

export interface Vocabulaire {
  enigme: Nom;
  parcours: Nom;
  equipe: Nom;
  souffleur: Nom;
  monEquipe: string;
  /** Titre de l'intrigue du jeu de l'oie. */
  titreOie: string;
}

export const vocabulaireNeutre: Vocabulaire = {
  enigme: {
    singulier: 'énigme', pluriel: 'énigmes', Singulier: 'Énigme', Pluriel: 'Énigmes',
    un: 'une énigme', le: "l'énigme", les: 'les énigmes', feminin: true,
  },
  parcours: {
    singulier: 'parcours', pluriel: 'parcours', Singulier: 'Parcours', Pluriel: 'Parcours',
    un: 'un parcours', le: 'le parcours', les: 'les parcours', feminin: false,
  },
  equipe: {
    singulier: 'équipe', pluriel: 'équipes', Singulier: 'Équipe', Pluriel: 'Équipes',
    un: 'une équipe', le: "l'équipe", les: 'les équipes', feminin: true,
  },
  souffleur: {
    singulier: 'aide', pluriel: 'aides', Singulier: 'Aide', Pluriel: 'Aides',
    un: 'une aide', le: "l'aide", les: 'les aides', feminin: true,
  },
  monEquipe: 'Mon équipe',
  titreOie: "Le jeu de l'oie",
};

export const vocabulaireOfficiel2027: Vocabulaire = {
  enigme: {
    singulier: 'intrigue', pluriel: 'intrigues', Singulier: 'Intrigue', Pluriel: 'Intrigues',
    un: 'une intrigue', le: "l'intrigue", les: 'les intrigues', feminin: true,
  },
  parcours: {
    singulier: 'tournée', pluriel: 'tournées', Singulier: 'Tournée', Pluriel: 'Tournées',
    un: 'une tournée', le: 'la tournée', les: 'les tournées', feminin: true,
  },
  equipe: {
    singulier: 'troupe', pluriel: 'troupes', Singulier: 'Troupe', Pluriel: 'Troupes',
    un: 'une troupe', le: 'la troupe', les: 'les troupes', feminin: true,
  },
  souffleur: {
    singulier: 'souffleur', pluriel: 'souffleurs', Singulier: 'Souffleur', Pluriel: 'Souffleurs',
    un: 'un souffleur', le: 'le souffleur', les: 'les souffleurs', feminin: false,
  },
  monEquipe: 'Ma troupe',
  titreOie: "Le jeu de l'oie du théâtre",
};

export function vocabulaire(themeOfficiel: boolean): Vocabulaire {
  return themeOfficiel ? vocabulaireOfficiel2027 : vocabulaireNeutre;
}

/** Forme accordée au genre du nom : « résolue » / « résolu ». */
export function accorder(nom: Nom, feminin: string, masculin: string): string {
  return nom.feminin ? feminin : masculin;
}
