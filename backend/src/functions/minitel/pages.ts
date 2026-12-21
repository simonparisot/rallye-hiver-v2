import { e, page, champCsrf, urlSure } from './html';
import { Vocabulaire, accorder, vocabulaireNeutre } from './vocabulaire';

/**
 * Les pages du minitel. Fonctions pures : des données en entrée, du HTML en
 * sortie. Toute donnée passe par `e()` ; les adresses de PDF par `urlSure()`.
 */

export interface Contexte {
  /** Préfixe des liens internes : '' derrière CloudFront, '/test/minitel' en direct. */
  base: string;
  /** Site principal (https://rallyehiver.fr), pour les liens de repli. */
  sitePrincipal: string;
  v: Vocabulaire;
  /** Jeton anti-CSRF de la session. */
  csrf: string;
  nomAffiche?: string;
}

export interface ContexteAnonyme {
  base: string;
  sitePrincipal: string;
  /** Jeton de double soumission (cookie __Host-mt_pre). */
  pre: string;
}

function lien(base: string, chemin: string): string {
  return `${base}${chemin}`;
}

export function nav(ctx: Contexte): string {
  const b = ctx.base;
  return `<div class="nav"><a href="${e(lien(b, '/'))}">Accueil</a> | <a href="${e(lien(b, '/enigmes'))}">${e(ctx.v.enigme.Pluriel)}</a> | <a href="${e(lien(b, '/parcours'))}">${e(ctx.v.parcours.Pluriel)}</a> | <a href="${e(lien(b, '/equipe'))}">${e(ctx.v.monEquipe)}</a> | <form class="inline" method="post" action="${e(lien(b, '/deconnexion'))}">${champCsrf(ctx.csrf)}<button type="submit">Se déconnecter</button></form>${ctx.nomAffiche ? ` <small>(${e(ctx.nomAffiche)})</small>` : ''}</div>`;
}

function pageConnectee(ctx: Contexte, titre: string, corps: string): string {
  return page({ titre, nav: nav(ctx), sitePrincipal: ctx.sitePrincipal }, corps);
}

/** « lundi 21 décembre 2026 à 21 h 50 », heure de Paris. */
export function dateParis(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const jour = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
  const heure = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(d)
    .replace(':', ' h ');
  return `${jour} à ${heure}`;
}

function bloc(classe: 'ok' | 'ko' | 'presque' | 'info', texte: string): string {
  return `<div class="${classe}">${texte}</div>`;
}

// ---------------------------------------------------------------------------
// Pages anonymes
// ---------------------------------------------------------------------------

export function pageConnexion(
  ctx: ContexteAnonyme,
  options: { erreur?: string; info?: string; email?: string } = {}
): string {
  const b = ctx.base;
  return page(
    { titre: 'Connexion', sitePrincipal: ctx.sitePrincipal },
    `${options.info ? bloc('info', e(options.info)) : ''}${options.erreur ? bloc('ko', e(options.erreur)) : ''}
<form method="post" action="${e(lien(b, '/connexion'))}" accept-charset="UTF-8">
<input type="hidden" name="pre" value="${e(ctx.pre)}">
<label for="email">Adresse e-mail</label>
<input type="email" id="email" name="email" value="${e(options.email)}" autocomplete="username" required>
<label for="mdp">Mot de passe</label>
<input type="password" id="mdp" name="motDePasse" autocomplete="current-password" required>
<p><button type="submit">Se connecter</button></p>
</form>
<p><a href="${e(lien(b, '/inscription'))}">Créer un compte</a> | <a href="${e(lien(b, '/mot-de-passe-oublie'))}">Mot de passe oublié</a></p>`
  );
}

export function pageInscription(
  ctx: ContexteAnonyme,
  options: { erreur?: string; email?: string; nom?: string } = {}
): string {
  const b = ctx.base;
  return page(
    { titre: 'Créer un compte', sitePrincipal: ctx.sitePrincipal },
    `${options.erreur ? bloc('ko', e(options.erreur)) : ''}
<form method="post" action="${e(lien(b, '/inscription'))}" accept-charset="UTF-8">
<input type="hidden" name="pre" value="${e(ctx.pre)}">
<label for="nom">Nom affiché</label>
<input type="text" id="nom" name="nom" value="${e(options.nom)}" maxlength="100" required>
<label for="email">Adresse e-mail</label>
<input type="email" id="email" name="email" value="${e(options.email)}" autocomplete="username" required>
<label for="mdp">Mot de passe (8 caractères au moins, avec une majuscule, une minuscule et un chiffre)</label>
<input type="password" id="mdp" name="motDePasse" autocomplete="new-password" required>
<p><button type="submit">Créer mon compte</button></p>
</form>
<p><a href="${e(lien(b, '/connexion'))}">J'ai déjà un compte</a></p>`
  );
}

export function pageMotDePasseOublie(ctx: ContexteAnonyme, options: { erreur?: string; email?: string } = {}): string {
  const b = ctx.base;
  return page(
    { titre: 'Mot de passe oublié', sitePrincipal: ctx.sitePrincipal },
    `${options.erreur ? bloc('ko', e(options.erreur)) : ''}
<p>Indiquez votre adresse e-mail : vous recevrez un code pour choisir un nouveau mot de passe.</p>
<form method="post" action="${e(lien(b, '/mot-de-passe-oublie'))}" accept-charset="UTF-8">
<input type="hidden" name="pre" value="${e(ctx.pre)}">
<label for="email">Adresse e-mail</label>
<input type="email" id="email" name="email" value="${e(options.email)}" autocomplete="username" required>
<p><button type="submit">Recevoir le code</button></p>
</form>
<p><a href="${e(lien(b, '/reinitialiser'))}">J'ai déjà un code</a> | <a href="${e(lien(b, '/connexion'))}">Retour à la connexion</a></p>`
  );
}

export function pageReinitialiser(
  ctx: ContexteAnonyme,
  options: { erreur?: string; info?: string; email?: string } = {}
): string {
  const b = ctx.base;
  return page(
    { titre: 'Nouveau mot de passe', sitePrincipal: ctx.sitePrincipal },
    `${options.info ? bloc('info', e(options.info)) : ''}${options.erreur ? bloc('ko', e(options.erreur)) : ''}
<form method="post" action="${e(lien(b, '/reinitialiser'))}" accept-charset="UTF-8">
<input type="hidden" name="pre" value="${e(ctx.pre)}">
<label for="email">Adresse e-mail</label>
<input type="email" id="email" name="email" value="${e(options.email)}" autocomplete="username" required>
<label for="code">Code reçu par e-mail</label>
<input type="text" id="code" name="code" autocomplete="one-time-code" required>
<label for="mdp">Nouveau mot de passe (8 caractères au moins, avec une majuscule, une minuscule et un chiffre)</label>
<input type="password" id="mdp" name="motDePasse" autocomplete="new-password" required>
<p><button type="submit">Changer le mot de passe</button></p>
</form>
<p><a href="${e(lien(b, '/connexion'))}">Retour à la connexion</a></p>`
  );
}

// ---------------------------------------------------------------------------
// Accueil
// ---------------------------------------------------------------------------

export interface DonneesAccueil {
  avantLancement: boolean;
  launchAt: string;
  equipe: { teamName: string; hasPaid: boolean } | null;
  demandesEnvoyees: string[];
}

function statutJeu(d: { avantLancement: boolean; launchAt: string }): string {
  return d.avantLancement
    ? `<p>Le rallye commence le <strong>${e(dateParis(d.launchAt))}</strong> (heure de Paris).</p>`
    : '<p><strong>Le rallye est lancé.</strong></p>';
}

export function pageAccueil(ctx: Contexte, d: DonneesAccueil): string {
  const v = ctx.v;
  const b = ctx.base;
  let equipe: string;
  if (d.equipe) {
    equipe = `<p>${e(v.equipe.Singulier)} : <strong>${e(d.equipe.teamName)}</strong>.</p>`;
    equipe += d.equipe.hasPaid
      ? '<p>Inscription : <strong>payée</strong>.</p>'
      : `<p>Inscription : <strong>non payée</strong>.</p>${formulairePaiement(ctx)}`;
  } else {
    equipe = `<p>Vous n'avez pas encore d'${e(v.equipe.singulier)}. <a href="${e(lien(b, '/equipe'))}">Créer ou rejoindre ${e(v.equipe.un)}</a>.</p>`;
    if (d.demandesEnvoyees.length > 0) {
      equipe += `<p>Demande en attente auprès de : ${d.demandesEnvoyees.map((n) => `<strong>${e(n)}</strong>`).join(', ')}.</p>`;
    }
  }
  return pageConnectee(
    ctx,
    'Accueil',
    `${statutJeu(d)}
<h2>${e(v.monEquipe)}</h2>
${equipe}
<h2>Jouer</h2>
<ul>
<li><a href="${e(lien(b, '/enigmes'))}">${e(v.enigme.Pluriel)}</a> : énoncés en PDF et mots de passe</li>
<li><a href="${e(lien(b, '/parcours'))}">${e(v.parcours.Pluriel)}</a></li>
<li><a href="${e(lien(b, '/equipe'))}">${e(v.monEquipe)}</a></li>
</ul>
<p>${e(v.souffleur.Pluriel)} et classement : sur le <a href="${e(ctx.sitePrincipal)}">site principal</a>.</p>`
  );
}

function formulairePaiement(ctx: Contexte): string {
  return `<form class="inline" method="post" action="${e(lien(ctx.base, '/equipe/payer'))}">${champCsrf(ctx.csrf)}<button type="submit">Payer l'inscription</button></form>`;
}

// ---------------------------------------------------------------------------
// Énigmes
// ---------------------------------------------------------------------------

export interface EnigmeVue {
  id: string;
  numero: number;
  titre: string;
  resolue: boolean;
  pdfUrl?: string;
  preliminaire: boolean;
  /** Intrigue jouée sur le plateau du jeu de l'oie. */
  oie: boolean;
}

export interface ResultatTentative {
  id: string;
  succes: boolean;
  presque: boolean;
  message: string;
}

export interface DonneesEnigmes {
  acces: boolean;
  avantLancement: boolean;
  launchAt: string;
  enigmes: EnigmeVue[];
  resultat?: ResultatTentative;
  erreur?: { id: string; message: string };
}

function blocResultat(r: ResultatTentative): string {
  return bloc(r.succes ? 'ok' : r.presque ? 'presque' : 'ko', `${r.succes ? 'Juste' : r.presque ? 'Presque' : 'Faux'} : ${e(r.message)}`);
}

export function pageEnigmes(ctx: Contexte, d: DonneesEnigmes): string {
  const v = ctx.v;
  const b = ctx.base;
  const intro: string[] = [];
  if (!d.acces) {
    intro.push(
      bloc(
        'info',
        `Pour accéder aux ${e(v.enigme.pluriel)}, rejoignez ou créez ${e(v.equipe.un)} depuis « <a href="${e(lien(b, '/equipe'))}">${e(v.monEquipe)}</a> », puis réglez les frais d'inscription.`
      )
    );
  } else if (d.avantLancement) {
    intro.push(
      bloc(
        'info',
        `Le rallye commence le <strong>${e(dateParis(d.launchAt))}</strong>. En attendant, voici les ${e(v.enigme.pluriel)} préliminaires.`
      )
    );
  }

  const items = d.enigmes.map((en) => {
    const etat = en.resolue ? accorder(v.enigme, 'résolue', 'résolu') : accorder(v.enigme, 'non résolue', 'non résolu');
    const ancre = `e-${en.id}`;
    const morceaux: string[] = [
      `<h2>${e(en.numero)}. ${e(en.titre)} - <span class="etat">${e(etat)}</span></h2>`,
    ];
    if (d.acces) {
      const pdf = urlSure(en.pdfUrl);
      if (pdf) {
        morceaux.push(`<p><a href="${e(pdf)}">Ouvrir l'énoncé (PDF)</a></p>`);
      }
      if (en.oie) {
        morceaux.push(
          `<p>${e(v.titreOie)} : cette ${e(v.enigme.singulier)} se joue sur le plateau du site principal : <a href="${e(ctx.sitePrincipal + '/oie')}">ouvrir le plateau</a>.</p>`
        );
      } else {
        morceaux.push(
          `<form method="post" action="${e(lien(b, '/enigmes') + '#' + ancre)}" accept-charset="UTF-8">${champCsrf(ctx.csrf)}<input type="hidden" name="enigmaId" value="${e(en.id)}"><label for="mdp-${e(en.id)}">Mot de passe</label><input type="text" id="mdp-${e(en.id)}" name="motDePasse" autocomplete="off" autocapitalize="off" spellcheck="false" required> <button type="submit">Valider</button></form>`
        );
      }
      if (d.resultat && d.resultat.id === en.id) morceaux.push(blocResultat(d.resultat));
      if (d.erreur && d.erreur.id === en.id) morceaux.push(bloc('ko', e(d.erreur.message)));
    }
    return `<div class="item" id="${e(ancre)}">${morceaux.join('\n')}</div>`;
  });

  const enTete =
    d.resultat || d.erreur
      ? (d.resultat ? blocResultat(d.resultat) : bloc('ko', e(d.erreur!.message)))
      : '';

  const vide = d.enigmes.length === 0 ? `<p>Aucune ${e(v.enigme.singulier)} pour le moment.</p>` : '';

  return pageConnectee(ctx, v.enigme.Pluriel, `${intro.join('\n')}${enTete}${vide}\n${items.join('\n')}`);
}

// ---------------------------------------------------------------------------
// Parcours (tournées)
// ---------------------------------------------------------------------------

export interface TourneeVue {
  id: string;
  numero: number;
  titre: string;
  debloquee: boolean;
  validee: boolean;
  pdfUrl?: string;
  hasPassword: boolean;
  requises: { numero: number; titre: string; resolue: boolean }[];
}

export interface DonneesTournees {
  acces: boolean;
  avantLancement: boolean;
  launchAt: string;
  tournees: TourneeVue[];
  resultat?: ResultatTentative;
  erreur?: { id: string; message: string };
}

export function pageTournees(ctx: Contexte, d: DonneesTournees): string {
  const v = ctx.v;
  const b = ctx.base;
  const p = v.parcours;

  if (d.avantLancement) {
    return pageConnectee(
      ctx,
      p.Pluriel,
      bloc('info', `Les ${e(p.pluriel)} ouvriront au lancement du rallye, le <strong>${e(dateParis(d.launchAt))}</strong>.`)
    );
  }

  const intro = d.acces
    ? ''
    : bloc(
        'info',
        `Pour accéder aux ${e(p.pluriel)}, rejoignez ou créez ${e(v.equipe.un)} depuis « <a href="${e(lien(b, '/equipe'))}">${e(v.monEquipe)}</a> », puis réglez les frais d'inscription.`
      );

  const items = d.tournees.map((t) => {
    const ancre = `p-${t.id}`;
    let etat: string;
    if (!d.acces) etat = '';
    else if (t.validee) etat = accorder(p, 'validée', 'validé');
    else if (t.debloquee) etat = accorder(p, 'débloquée', 'débloqué');
    else etat = accorder(p, 'verrouillée', 'verrouillé');
    const morceaux: string[] = [
      `<h2>${e(t.numero)}. ${e(t.titre)}${etat ? ` - <span class="etat">${e(etat)}</span>` : ''}</h2>`,
    ];
    if (d.acces) {
      if (!t.debloquee) {
        const liste = t.requises
          .map((r) => {
            const titre = r.titre === 'Intrigue à venir' ? `${v.enigme.Singulier} à venir` : r.titre;
            return `<li>n° ${e(r.numero)} ${e(titre)}${r.resolue ? ' (résolue)' : ''}</li>`;
          })
          .join('');
        morceaux.push(
          `<p>Pour ${accorder(p, 'la', 'le')} débloquer, résolvez au moins une de ces ${e(v.enigme.pluriel)} :</p><ul>${liste}</ul>`
        );
      } else {
        const pdf = urlSure(t.pdfUrl);
        if (pdf) morceaux.push(`<p><a href="${e(pdf)}">Ouvrir le document (PDF)</a></p>`);
        if (t.validee) {
          morceaux.push(`<p>Mot de passe de fin trouvé.</p>`);
        } else if (!t.hasPassword) {
          morceaux.push(`<p>Le mot de passe de fin n'est pas encore disponible.</p>`);
        } else {
          morceaux.push(
            `<form method="post" action="${e(lien(b, '/parcours') + '#' + ancre)}" accept-charset="UTF-8">${champCsrf(ctx.csrf)}<input type="hidden" name="parcoursId" value="${e(t.id)}"><label for="mdp-${e(t.id)}">Mot de passe de fin</label><input type="text" id="mdp-${e(t.id)}" name="motDePasse" autocomplete="off" autocapitalize="off" spellcheck="false" required> <button type="submit">Valider</button></form>`
          );
        }
      }
      if (d.resultat && d.resultat.id === t.id) morceaux.push(blocResultat(d.resultat));
      if (d.erreur && d.erreur.id === t.id) morceaux.push(bloc('ko', e(d.erreur.message)));
    }
    return `<div class="item" id="${e(ancre)}">${morceaux.join('\n')}</div>`;
  });

  const enTete =
    d.resultat || d.erreur
      ? (d.resultat ? blocResultat(d.resultat) : bloc('ko', e(d.erreur!.message)))
      : '';
  const vide = d.tournees.length === 0 ? `<p>Aucun${accorder(p, 'e', '')} ${e(p.singulier)} pour le moment.</p>` : '';

  return pageConnectee(ctx, p.Pluriel, `${intro}${enTete}${vide}\n${items.join('\n')}`);
}

// ---------------------------------------------------------------------------
// Équipe (troupe)
// ---------------------------------------------------------------------------

export interface DonneesEquipe {
  equipe: {
    teamId: string;
    teamName: string;
    hasPaid: boolean;
    leaderId: string;
    membres: { userId: string; displayName: string }[];
    demandes: { userId: string; displayName: string }[];
  } | null;
  /** Équipes auxquelles le compte a demandé à adhérer. */
  demandesEnvoyees: { teamId: string; teamName: string }[];
  /** Équipes que l'on peut rejoindre. */
  equipesOuvertes: { teamId: string; teamName: string; memberCount: number }[];
  message?: { type: 'ok' | 'ko' | 'info'; texte: string };
  nomSaisi?: string;
}

export function pageEquipe(ctx: Contexte, d: DonneesEquipe): string {
  const v = ctx.v;
  const b = ctx.base;
  const q = v.equipe;
  const parts: string[] = [];
  if (d.message) parts.push(bloc(d.message.type, e(d.message.texte)));

  if (d.equipe) {
    const eq = d.equipe;
    parts.push(`<p>${e(q.Singulier)} : <strong>${e(eq.teamName)}</strong></p>`);
    parts.push(
      eq.hasPaid
        ? '<p>Inscription : <strong>payée</strong>.</p>'
        : `<p>Inscription : <strong>non payée</strong>.</p>${formulairePaiement(ctx)}<p><small>Le paiement se fait sur la page sécurisée de Stripe, puis vous revenez ici.</small></p>`
    );
    parts.push(`<h2>Membres</h2><ul>${eq.membres
      .map((m) => `<li>${e(m.displayName)}${m.userId === eq.leaderId ? ' (chef)' : ''}</li>`)
      .join('')}</ul>`);
    parts.push('<h2>Demandes reçues</h2>');
    if (eq.demandes.length === 0) {
      parts.push('<p>Aucune demande en attente.</p>');
    } else {
      parts.push(
        `<ul>${eq.demandes
          .map(
            (dm) =>
              `<li>${e(dm.displayName)} <form class="inline" method="post" action="${e(lien(b, '/equipe/approuver'))}">${champCsrf(ctx.csrf)}<input type="hidden" name="userId" value="${e(dm.userId)}"><button type="submit">Accepter</button></form> <form class="inline" method="post" action="${e(lien(b, '/equipe/refuser'))}">${champCsrf(ctx.csrf)}<input type="hidden" name="userId" value="${e(dm.userId)}"><button type="submit">Refuser</button></form></li>`
          )
          .join('')}</ul>`
      );
    }
    return pageConnectee(ctx, v.monEquipe, parts.join('\n'));
  }

  parts.push(`<p>Vous n'avez pas encore d'${e(q.singulier)}.</p>`);

  if (d.demandesEnvoyees.length > 0) {
    parts.push('<h2>Vos demandes en attente</h2>');
    parts.push(
      `<ul>${d.demandesEnvoyees
        .map(
          (t) =>
            `<li>${e(t.teamName)} <form class="inline" method="post" action="${e(lien(b, '/equipe/annuler'))}">${champCsrf(ctx.csrf)}<input type="hidden" name="teamId" value="${e(t.teamId)}"><button type="submit">Annuler la demande</button></form></li>`
        )
        .join('')}</ul>`
    );
  }

  parts.push(`<h2>Créer ${e(q.un)}</h2>`);
  parts.push(
    `<form method="post" action="${e(lien(b, '/equipe/creer'))}" accept-charset="UTF-8">${champCsrf(ctx.csrf)}<label for="nom">Nom de ${e(q.le)}</label><input type="text" id="nom" name="nom" value="${e(d.nomSaisi)}" maxlength="100" required> <button type="submit">Créer</button></form>`
  );

  parts.push(`<h2>Rejoindre ${e(q.un)}</h2>`);
  const ouvertes = d.equipesOuvertes;
  if (ouvertes.length === 0) {
    parts.push(`<p>Aucune ${e(q.singulier)} à rejoindre pour le moment.</p>`);
  } else {
    parts.push(
      `<ul>${ouvertes
        .map(
          (t) =>
            `<li>${e(t.teamName)} (${e(t.memberCount)} membre${t.memberCount > 1 ? 's' : ''}) <form class="inline" method="post" action="${e(lien(b, '/equipe/rejoindre'))}">${champCsrf(ctx.csrf)}<input type="hidden" name="teamId" value="${e(t.teamId)}"><button type="submit">Demander à rejoindre</button></form></li>`
        )
        .join('')}</ul>`
    );
  }
  return pageConnectee(ctx, v.monEquipe, parts.join('\n'));
}

// ---------------------------------------------------------------------------
// Erreurs
// ---------------------------------------------------------------------------

export function pageErreur(
  ctx: Contexte | null,
  titre: string,
  message: string,
  options: { base: string; sitePrincipal: string }
): string {
  const corps = `${bloc('ko', e(message))}<p><a href="${e(options.base + '/')}">Retour à l'accueil</a></p>`;
  return ctx ? pageConnectee(ctx, titre, corps) : page({ titre, sitePrincipal: options.sitePrincipal }, corps);
}

/**
 * Les messages d'erreur des opérations partagées sont en anglais (ceux de
 * l'API JSON, que le site principal traduit) : le minitel les traduit ici.
 */
export function traduireErreur(message: string, v: Vocabulaire = vocabulaireNeutre): string {
  const q = v.equipe;
  const table: Record<string, string> = {
    'Team name is required': `Le nom de ${q.le} est obligatoire.`,
    'A team with this name already exists': `Ce nom de ${q.singulier} est déjà pris.`,
    'You are already in a team': `Vous faites déjà partie d'${q.un}.`,
    'Team not found': `${q.Singulier} introuvable.`,
    'User not found': 'Compte introuvable.',
    'You already have a pending request for this team': `Vous avez déjà demandé à rejoindre cette ${q.singulier}.`,
    'Only team members can approve join requests': `Seuls les membres de ${q.le} peuvent accepter une demande.`,
    'Only team members can reject join requests': `Seuls les membres de ${q.le} peuvent refuser une demande.`,
    'User does not have a pending request for this team': 'Cette demande n\'existe plus.',
    'Target user not found': 'Compte introuvable.',
    'User is already in a team': `Cette personne fait déjà partie d'${q.un}.`,
    'You do not have a pending request for this team': 'Cette demande n\'existe plus.',
    'Only team members can initiate payment': `Seuls les membres de ${q.le} peuvent payer l'inscription.`,
    'Team has already paid': `L'inscription de ${q.le} est déjà payée.`,
    'User must be in a team to attempt enigmas': `Il faut faire partie d'${q.un} pour jouer.`,
    'User must be in a team': `Il faut faire partie d'${q.un} pour jouer.`,
    'Team must complete payment to attempt enigmas': `L'inscription de ${q.le} doit être payée pour jouer.`,
    'Enigma not found': `${v.enigme.Singulier} introuvable.`,
    'This enigma is not currently active': `${v.enigme.Singulier} indisponible pour le moment.`,
    'Parcours not found': `${v.parcours.Singulier} introuvable.`,
    'Parcours locked': `${v.parcours.Singulier} ${accorder(v.parcours, 'verrouillée', 'verrouillé')}.`,
    'Invalid verification code': 'Code incorrect.',
    'Password must be at least 8 characters long': 'Le mot de passe doit faire au moins 8 caractères.',
    'Password must contain at least one uppercase letter': 'Le mot de passe doit contenir une majuscule.',
    'Password must contain at least one lowercase letter': 'Le mot de passe doit contenir une minuscule.',
    'Password must contain at least one number': 'Le mot de passe doit contenir un chiffre.',
  };
  return table[message] ?? message;
}
