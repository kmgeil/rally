export function formatDateForEmail(dateStr) {
  if (!dateStr) return 'Flexible date';
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return dateStr;
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatTimeForEmail(timeStr) {
  if (!timeStr) return 'Flexible time';
  const [h, m] = timeStr.split(':').map(Number);
  if (isNaN(h)) return timeStr;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildAlertEmailHtml({ title, dateLabel, timeLabel, postedBy, appUrl, unsubscribeUrl }) {
  const safeTitle = escapeHtml(title);
  const safePostedBy = escapeHtml(postedBy);

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>New open spot: ${safeTitle}</title>
</head>
<body style="margin:0; padding:0; background:#e9e5d8; font-family: 'Segoe UI', system-ui, sans-serif;">

  <div style="max-width:520px; margin:0 auto; padding:24px 12px;">
    <div style="background:#fff; border-radius:10px; overflow:hidden; box-shadow:0 2px 10px rgba(0,0,0,0.12); border:1px solid #e0dccf;">

      <div style="padding:0;">
        <div style="background:#2E5339; padding:22px 24px; text-align:center;">
          <div style="font-size:11px; letter-spacing:0.18em; color:#D4E157; font-weight:700; margin-bottom:6px;">
            CARDIO CLASS EXCHANGE
          </div>
          <div style="font-family: Arial Narrow, Oswald, sans-serif; font-weight:800; font-size:28px; letter-spacing:0.02em; color:#F6F4EE; text-transform:uppercase;">
            Rally
          </div>
        </div>

        <div style="height:6px; background-image:repeating-linear-gradient(90deg, #F6F4EE 0 14px, transparent 14px 24px); opacity:0.35; background-color:#2E5339;"></div>

        <div style="padding:28px 24px 8px;">
          <p style="margin:0 0 18px; font-size:15px; color:#16241C; line-height:1.5;">
            A new spot just opened up:
          </p>

          <div style="border:1px solid #e6e2d8; border-radius:12px; overflow:hidden; margin-bottom:20px;">
            <div style="background:#2E5339; color:#F6F4EE; padding:12px 16px; display:flex; justify-content:space-between; align-items:center;">
              <span style="font-family: Arial Narrow, Oswald, sans-serif; font-weight:700; font-size:17px; text-transform:uppercase;">
                ${safeTitle}
              </span>
              <span style="background:#D4E157; color:#16241C; font-size:11px; font-weight:800; letter-spacing:0.05em; border-radius:999px; padding:4px 10px;">
                OPEN
              </span>
            </div>
            <div style="padding:14px 16px; font-size:14px; color:#16241C;">
              <div style="font-weight:600;">${dateLabel} &middot; ${timeLabel}</div>
              <div style="color:#7a8074; font-size:12.5px; margin-top:6px;">Posted by ${safePostedBy}</div>
            </div>
          </div>

          <p style="margin:0 0 24px; font-size:14px; color:#3a3f34; line-height:1.5;">
            First come, first served — head to the board to claim it.
          </p>

          <div style="text-align:center; margin-bottom:8px;">
            <a href="${appUrl}" style="display:inline-block; background:#2E5339; color:#F6F4EE; text-decoration:none; font-weight:700; font-size:14px; padding:12px 28px; border-radius:8px;">
              Open Rally
            </a>
          </div>
        </div>

        <div style="padding:20px 24px 26px; border-top:1px solid #eee; margin-top:8px;">
          <p style="margin:0; font-size:11.5px; color:#9a9a92; line-height:1.6; text-align:center;">
            You're getting this because you signed up for new-spot alerts on Rally.<br>
            <a href="${unsubscribeUrl}" style="color:#2B5B84; text-decoration:underline;">Unsubscribe from these alerts</a>
          </p>
        </div>
      </div>
    </div>
  </div>

</body>
</html>`;
}
