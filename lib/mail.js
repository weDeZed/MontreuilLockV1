// Envoi de l'e-mail « mot de passe oublié ». Seul e-mail envoyé par le site.
// Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS et MAIL_FROM pour l'activer.
// Sans configuration, le lien est écrit dans la console du serveur
// et un organisateur peut aussi générer un lien depuis l'espace « Membres ».
let transporter = null;
if (process.env.SMTP_HOST) {
  const nodemailer = require('nodemailer');
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_PORT === '465',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}

async function sendResetMail(to, pseudo, link) {
  const text = `Salut ${pseudo},\n\nPour choisir un nouveau mot de passe, ouvre ce lien (valable 1 heure) :\n${link}\n\nSi tu n'as rien demandé, ignore ce message.`;
  if (!transporter) {
    console.log(`[mot de passe oublié] ${to} → ${link}`);
    return false;
  }
  await transporter.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject: 'Réinitialisation de ton mot de passe',
    text,
  });
  return true;
}

module.exports = { sendResetMail, mailEnabled: () => !!transporter };
