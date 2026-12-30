// Pages de Scribe, dans le style de bastienchamp.com.
const page = (body, { menu = "", script = "", classe = "simple" } = {}) => `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<title>Scribe</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap">
<link rel="stylesheet" href="/scribe.css">
<link rel="icon" type="image/png" href="/img/favicon.png">
${script}
</head>
<body class="${classe}">
<header><a class="logo" href="/">BASTIEN CHAMP</a>${menu}</header>
<main>${body}</main>
</body>
</html>`;

export const loginPage = (message = "") =>
  page(`<h1>scribe</h1>
<p>Cet espace est privé.</p>
${message ? `<p class="message" role="alert">${message}</p>` : ""}
<a class="action" href="/scribe/login">se connecter avec Google <span aria-hidden="true">&#8594;</span></a>`);

// L'écran est vide ici : public/scribe.js le remplit après la connexion.
export const homePage = () =>
  page(
    `<div class="titre"><h1>scribe</h1><p id="etat" aria-live="polite">Chargement…</p></div>
<section id="vide" hidden><h2>rien à traiter</h2><p id="vide-texte"></p></section>
<div id="boite" hidden>
<nav id="liste" aria-label="Mails à traiter"><div id="mails"></div>
<button id="voir-reportes" class="lien" aria-expanded="false" hidden></button><div id="reportes" hidden></div></nav>
<article id="fiche" hidden>
<button id="retour" class="lien"><span aria-hidden="true">&#8592;</span> tous les mails</button>
<h2 id="de" tabindex="-1"></h2>
<p id="sujet" class="discret"></p>
<p id="resume"></p>
<p id="alerte" class="message"></p>
<button id="voir-origine" class="lien" aria-expanded="false">voir le mail d’origine</button>
<div id="origine" hidden></div>
<div id="reponse">
<label for="to">à</label><input id="to" autocomplete="off" inputmode="email">
<label for="cc">copie</label><input id="cc" autocomplete="off" inputmode="email">
<label for="texte">réponse</label><textarea id="texte"></textarea>
<p id="traduction" class="discret"></p>
<div class="rang"><button id="court" class="puce">Plus court</button><button id="chaleureux" class="puce">Plus chaleureux</button><button id="precedent" class="puce" hidden>Version précédente</button></div>
<form id="demander"><label for="demande">dire autre chose à Scribe</label><div class="rang"><input id="demande" autocomplete="off" placeholder="Propose plutôt jeudi matin"><button class="puce">Demander</button></div>
<p class="discret">Scribe réécrit à son prochain passage, si ton Mac est allumé.</p></form>
</div>
<div id="actions" class="rang"><button id="envoyer" class="fort">Envoyer</button><button id="fait" class="fort">C’est fait</button><button id="plus-tard" class="puce">Plus tard</button><button id="ignorer" class="puce">Ignorer</button></div>
<section id="confirmer" hidden><h3 id="confirmer-titre" tabindex="-1">envoyer ce mail ?</h3><dl id="confirmer-qui"></dl><pre id="confirmer-texte"></pre>
<div class="rang"><button id="oui" class="fort">Confirmer l’envoi</button><button id="non" class="puce">Modifier</button></div></section>
</article>
</div>
<details><summary>consignes pour Scribe</summary><label for="consignes">ce qu’il doit mettre en avant ou ignorer, à chaque passage</label><textarea id="consignes" placeholder="Ne me montre plus les invitations d’agenda."></textarea><button id="garder" class="puce">Enregistrer</button></details>
<div id="avis"><p id="avis-texte" role="status"></p><button id="annuler" hidden>Annuler</button></div>`,
    {
      menu: `<form method="post" action="/scribe/logout"><button>se déconnecter</button></form>`,
      script: `<script type="module" src="/scribe.js"></script>`,
      classe: "app",
    }
  );

export const lostPage = () =>
  page(`<h1>scribe</h1><p>Cette page n’existe pas.</p><a class="action" href="/scribe">revenir à Scribe</a>`);

export const closedPage = () => page(`<h1>scribe</h1><p>Scribe n’est pas encore configuré.</p>`);
