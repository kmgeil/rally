import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { buildAlertEmailHtml, formatDateForEmail, formatTimeForEmail } from './_email-template.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const secret = req.headers['x-webhook-secret'];
  if (!secret || secret !== process.env.WEBHOOK_SECRET) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const record = req.body?.record;
  if (!record || record.type !== 'offer' || record.status !== 'open') {
    res.status(200).json({ skipped: true });
    return;
  }

  const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

  const { data: subscribers, error: subError } = await supabase.from('subscribers').select('email');
  if (subError) {
    console.error('Failed to load subscribers', subError);
    res.status(500).json({ error: 'Failed to load subscribers' });
    return;
  }

  if (!subscribers || subscribers.length === 0) {
    res.status(200).json({ sent: 0 });
    return;
  }

  const resend = new Resend(process.env.RESEND_API_KEY);
  const appUrl = process.env.PUBLIC_APP_URL;
  const dateLabel = formatDateForEmail(record.day);
  const timeLabel = formatTimeForEmail(record.time);

  const results = await Promise.allSettled(
    subscribers.map(({ email }) => {
      const html = buildAlertEmailHtml({
        title: record.title,
        dateLabel,
        timeLabel,
        postedBy: record.posted_by,
        appUrl,
        unsubscribeUrl: `${appUrl}/api/unsubscribe?email=${encodeURIComponent(email)}`,
      });
      return resend.emails.send({
        from: 'Rally <onboarding@resend.dev>',
        to: email,
        subject: `New open spot: ${record.title}`,
        html,
      });
    })
  );

  const sent = results.filter(r => r.status === 'fulfilled').length;
  const failed = results.length - sent;
  if (failed) {
    console.error(`${failed} alert email(s) failed to send`, results.filter(r => r.status === 'rejected'));
  }

  res.status(200).json({ sent, failed });
}
