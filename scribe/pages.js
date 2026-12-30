// Pages de Scribe, dans le style de bastienchamp.com.
const page = (body, menu = "") => `<!DOCTYPE html>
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
</head>
<body>
<header><a class="logo" href="/">BASTIEN CHAMP</a>${menu}</header>
<main>${body}</main>
</body>
</html>`;

export const loginPage = (message = "") =>
  page(`<h1>scribe</h1>
<p>Cet espace est privé.</p>
${message ? `<p class="message" role="alert">${message}</p>` : ""}
<a class="action" href="/scribe/login">se connecter avec Google <span aria-hidden="true">&#8594;</span></a>`);

const GMAIL = {
  ok: "Gmail est connecté. Tes mails arriveront ici.",
  expired: "L’accès à Gmail a expiré. Déconnecte-toi, puis reconnecte-toi.",
  disabled: "Gmail API n’est pas activée dans ton projet Google. Active-la, attends quelques minutes, puis recharge la page.",
  error: "Gmail n’a pas répondu. Recharge la page dans un instant.",
};

export const homePage = (gmail) =>
  page(
    `<h1>scribe</h1>
<p>${GMAIL[gmail]}</p>`,
    `<form method="post" action="/scribe/logout"><button>se déconnecter</button></form>`
  );

export const lostPage = () => page(`<h1>scribe</h1><p>Cette page n’existe pas.</p><a class="action" href="/scribe">revenir à Scribe</a>`);

export const closedPage = () => page(`<h1>scribe</h1><p>Scribe n’est pas encore configuré.</p>`);
