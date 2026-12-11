function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildOrderEmailHtml({ shopName, supplierName, items, message }) {
  const rows = (items || [])
    .map(
      (it) =>
        `<tr><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(it.name)}</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(String(it.qty))} ${escapeHtml(it.unit)}</td></tr>`
    )
    .join('');

  return `
    <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#1f2937;">
      <h2 style="color:#3730A3;">Stock Order from ${escapeHtml(shopName || 'Kirana Store')}</h2>
      <p>Namaste ${escapeHtml(supplierName || 'Supplier')},</p>
      <p>${escapeHtml(message)}</p>
      <table style="border-collapse:collapse;width:100%;margin:16px 0;">
        <thead>
          <tr style="background:#f5f5f5;">
            <th style="padding:8px 10px;border:1px solid #ddd;text-align:left;">Item</th>
            <th style="padding:8px 10px;border:1px solid #ddd;text-align:left;">Quantity</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="font-size:12px;color:#6b7280;">Sent via DukaanMitra</p>
    </div>
  `;
}

function parseFromEmail(fromEmail) {
  const raw = String(fromEmail || '').trim();
  const match = raw.match(/^(?:"?([^"<]+)"?\s*)?<([^>]+)>$/);
  if (match) {
    return { name: (match[1] || 'DukaanMitra').trim(), email: match[2].trim() };
  }
  return { name: 'DukaanMitra', email: raw };
}

export async function sendBrevoEmail({ to, toName, subject, html, text }) {
  const apiKey = process.env.BREVO_API_KEY;
  const fromEmail = process.env.FROM_EMAIL;
  if (!apiKey || !fromEmail) {
    const err = new Error('BREVO_API_KEY and FROM_EMAIL must be configured on the server.');
    err.isConfigError = true;
    throw err;
  }

  const sender = parseFromEmail(fromEmail);

  // Never auto-retry email sends after timeout.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender,
        to: [{ email: to, ...(toName ? { name: toName } : {}) }],
        replyTo: { email: sender.email, name: sender.name },
        subject,
        htmlContent: html,
        textContent: text,
      }),
      signal: controller.signal,
    });

    const body = await response.json().catch(() => ({}));
    console.log('[Brevo] response:', response.status, JSON.stringify(body));
    if (!response.ok) {
      const err = new Error(body?.message || body?.code || `Brevo failed with status ${response.status}`);
      err.isHttpFailure = true;
      throw err;
    }
    return body;
  } catch (err) {
    if (err.name === 'AbortError' || err.code === 'ETIMEDOUT' || err.code === 'UND_ERR_CONNECT_TIMEOUT') {
      const timeoutErr = new Error('Email request timed out. Delivery status is unknown.');
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
