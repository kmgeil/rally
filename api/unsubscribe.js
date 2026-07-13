import { createClient } from '@supabase/supabase-js';

function renderPage(heading, message) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Rally alerts</title>
</head>
<body style="margin:0; padding:0; background:#F6F4EE; font-family: 'Work Sans', 'Segoe UI', system-ui, sans-serif; color:#16241C;">
  <div style="max-width:480px; margin:60px auto; padding:0 20px; text-align:center;">
    <div style="font-size:12px; letter-spacing:0.18em; color:#2E5339; font-weight:700; margin-bottom:16px;">RALLY</div>
    <h1 style="font-size:20px; margin:0 0 12px;">${heading}</h1>
    <p style="font-size:14px; color:#3a3f34; line-height:1.5;">${message}</p>
  </div>
</body>
</html>`;
}

export default async function handler(req, res) {
  const email = (req.query.email || '').toString().trim();

  if (!email) {
    res.status(400).setHeader('Content-Type', 'text/html').send(
      renderPage('Missing email', 'No email address was provided in this link.')
    );
    return;
  }

  const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const { error } = await supabase.from('subscribers').delete().ilike('email', email);

  if (error) {
    console.error('Unsubscribe failed', error);
    res.status(500).setHeader('Content-Type', 'text/html').send(
      renderPage('Something went wrong', "We couldn't process your request. Please try again later.")
    );
    return;
  }

  res.status(200).setHeader('Content-Type', 'text/html').send(
    renderPage('You’re unsubscribed', `${email} has been removed from Rally new-spot alerts. You can resubscribe anytime from the app.`)
  );
}
