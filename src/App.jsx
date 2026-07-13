import React, { useState, useEffect, useRef } from 'react';
import { supabase } from './supabaseClient';

// Email used for the required post-claim notification
const STACY_EMAIL = 'Stacy.Brown@midtown.com';

const emptyForm = { type: 'offer', title: '', day: '', time: '', name: '', phone: '', email: '', note: '' };

function digitsOnly(s) { return (s || '').replace(/[^\d+]/g, ''); }

function formatDate(dateStr) {
  if (!dateStr) return 'Flexible date';
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return dateStr;
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function sortByClinicDate(arr) {
  return [...arr].sort((a, b) => {
    if (a.day && b.day) {
      if (a.day !== b.day) return a.day < b.day ? -1 : 1;
      return a.postedAt - b.postedAt;
    }
    if (a.day && !b.day) return -1;
    if (!a.day && b.day) return 1;
    return a.postedAt - b.postedAt;
  });
}

function formatTime(timeStr) {
  if (!timeStr) return 'Flexible time';
  const [h, m] = timeStr.split(':').map(Number);
  if (isNaN(h)) return timeStr;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

function parseStart(day, time) {
  if (!day || !time) return null;
  const d = new Date(`${day}T${time}:00`);
  return isNaN(d.getTime()) ? null : d;
}

function isExpired(l, now) {
  if (!l.day) return false; // no date set = flexible, never expires
  const start = parseStart(l.day, l.time);
  if (start) return start.getTime() <= now;
  // date but no time: expire at the end of that calendar day
  const endOfDay = new Date(`${l.day}T23:59:59`);
  return endOfDay.getTime() < now;
}

function formatCountdown(ms) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function claimWindowInfo(l, now) {
  const start = parseStart(l.day, l.time);
  if (!start) return null;
  const deadline = start.getTime() - 60 * 60 * 1000;
  const remaining = deadline - now;
  return remaining > 0 ? { closed: false, remaining } : { closed: true };
}

function buildTime24(hour12, minute, ampm) {
  if (!hour12 || minute === '' || !ampm) return '';
  let h = parseInt(hour12, 10) % 12;
  if (ampm === 'PM') h += 12;
  return `${String(h).padStart(2, '0')}:${minute}`;
}

// Queue fairness: rank posts that share the same date + start time,
// regardless of clinic name, in the order they were posted — mirrors
// the same-day sort already applied to the Open/Looking For lists.
function duplicateRank(listing, list) {
  if (!listing.day || !listing.time) return null;
  const matches = list
    .filter(x => x.type === listing.type
      && x.day === listing.day
      && x.time.trim() === listing.time.trim())
    .sort((a, b) => a.postedAt - b.postedAt);
  if (matches.length < 2) return null;
  return { rank: matches.findIndex(x => x.id === listing.id) + 1, total: matches.length };
}

// Converts a database row (snake_case) into the shape the UI works with (camelCase)
function rowToListing(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    day: row.day || '',
    time: row.time || '',
    postedBy: row.posted_by,
    postedPhone: row.posted_phone || '',
    postedEmail: row.posted_email || '',
    status: row.status,
    claimedBy: row.claimed_by,
    claimedPhone: row.claimed_phone,
    claimedEmail: row.claimed_email,
    notifyList: row.notify_list || [],
    postedAt: Number(row.posted_at),
    note: row.note || '',
  };
}

export default function ClinicSwapBoard() {
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [tab, setTab] = useState('open');
  const [toast, setToast] = useState('');
  const [now, setNow] = useState(Date.now());
  const [modal, setModal] = useState(null); // { type: 'claim' | 'waitlist' | 'remove' | 'subscribe', id }
  const [modalForm, setModalForm] = useState({ name: '', phone: '', email: '' });
  const [formError, setFormError] = useState('');
  const [subscribeMode, setSubscribeMode] = useState('join'); // 'join' | 'leave'
  const [timeParts, setTimeParts] = useState({ hour12: '', minute: '', ampm: '' });
  const mailtoRef = useRef(null);

  useEffect(() => { load(); }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  // Keep the board in sync across everyone's phones/browsers as listings change
  useEffect(() => {
    const channel = supabase
      .channel('listings-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'listings' }, () => {
        load();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  async function load() {
    setLoading(true);
    const { data, error } = await supabase
      .from('listings')
      .select('*')
      .order('posted_at', { ascending: false });
    if (error) {
      flash("Couldn't load the board — check your connection.");
      setListings([]);
    } else {
      setListings(data.map(rowToListing));
    }
    setLoading(false);
  }

  function flash(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  }

  async function submitSubscribe() {
    const email = modalForm.email.trim();
    if (!email) {
      flash('Enter an email.');
      return;
    }
    const { error } = await supabase.from('subscribers').insert({ email });
    if (error) {
      if (error.code === '23505') {
        flash("You're already signed up.");
        closeModal();
        return;
      }
      flash("Couldn't sign you up — check your connection.");
      return;
    }
    closeModal();
    flash("You'll get an email when new open spots are posted.");
  }

  async function submitUnsubscribe() {
    const email = modalForm.email.trim();
    if (!email) {
      flash('Enter the email you signed up with.');
      return;
    }
    const { error } = await supabase
      .from('subscribers')
      .delete()
      .ilike('email', email);
    if (error) {
      flash("Couldn't unsubscribe — check your connection.");
      return;
    }
    closeModal();
    flash("You've been removed from new-spot alerts.");
  }

  function updateTimePart(part, value) {
    const next = { ...timeParts, [part]: value };
    setTimeParts(next);
    setForm(f => ({ ...f, time: buildTime24(next.hour12, next.minute, next.ampm) }));
  }

  async function submitListing() {
    const missing = [];
    if (!form.title.trim()) missing.push('clinic name');
    if (form.type === 'offer' && !form.day) missing.push('day');
    if (form.type === 'offer' && !form.time) missing.push('start time');
    if (!form.name.trim()) missing.push('your name');
    if (!form.email.trim()) missing.push('your email');
    if (missing.length) {
      setFormError(`Missing: ${missing.join(', ')}.`);
      return;
    }
    setFormError('');

    const { data, error } = await supabase
      .from('listings')
      .insert({
        type: form.type,
        title: form.title.trim(),
        day: form.day.trim() || null,
        time: form.time.trim() || null,
        posted_by: form.name.trim(),
        posted_phone: digitsOnly(form.phone) || null,
        posted_email: form.email.trim(),
        note: form.note.trim() || null,
      })
      .select()
      .single();

    if (error) {
      setFormError("Something went wrong posting this: " + error.message);
      return;
    }

    setListings([rowToListing(data), ...listings]);
    setForm(emptyForm);
    setTimeParts({ hour12: '', minute: '', ampm: '' });
    setShowForm(false);
    flash('Spot posted to the board.');
  }

  function openModal(type, id) {
    setModal({ type, id });
    setModalForm({ name: '', phone: '', email: '' });
    setSubscribeMode('join');
  }

  function closeModal() {
    setModal(null);
  }

  async function submitClaim() {
    if (!modalForm.name || !modalForm.email) {
      flash('Fill in name and email.');
      return;
    }
    const listing = listings.find(l => l.id === modal.id);
    const claimedBy = modalForm.name.trim();
    const claimedPhone = digitsOnly(modalForm.phone);
    const claimedEmail = modalForm.email.trim();

    const { error } = await supabase
      .from('listings')
      .update({
        status: 'claimed',
        claimed_by: claimedBy,
        claimed_phone: claimedPhone || null,
        claimed_email: claimedEmail,
      })
      .eq('id', modal.id);

    if (error) {
      flash("Couldn't save the claim — check your connection.");
      return;
    }

    setListings(listings.map(l =>
      l.id === modal.id
        ? { ...l, status: 'claimed', claimedBy, claimedPhone, claimedEmail }
        : l
    ));

    if (listing) {
      const ccEmail = listing.type === 'want' ? claimedEmail : (listing.postedEmail || '');
      const mailto = `mailto:${STACY_EMAIL}?cc=${encodeURIComponent(ccEmail)}&subject=${encodeURIComponent('Clinic spot claimed: ' + listing.title)}&body=${encodeURIComponent(`Hi Stacy,\n\n${claimedBy} is taking the spot in "${listing.title}" on ${formatDate(listing.day)} at ${formatTime(listing.time)}, originally posted by ${listing.postedBy}.\n\nThanks!`)}`;
      if (mailtoRef.current) {
        mailtoRef.current.href = mailto;
        mailtoRef.current.click();
      }
    }
    closeModal();
    flash('Spot claimed — check your email app to send Stacy the notice.');
  }

  function cancel(id) {
    openModal('remove', id);
  }

  async function confirmRemove() {
    const id = modal.id;
    const { error } = await supabase.from('listings').delete().eq('id', id);
    if (error) {
      flash("Couldn't remove this — check your connection.");
      return;
    }
    setListings(listings.filter(l => l.id !== id));
    closeModal();
  }

  async function unclaim(id) {
    const { error } = await supabase
      .from('listings')
      .update({ status: 'open', claimed_by: null, claimed_phone: null, claimed_email: null })
      .eq('id', id);
    if (error) {
      flash("Couldn't reopen this — check your connection.");
      return;
    }
    const l = listings.find(x => x.id === id);
    setListings(listings.map(x =>
      x.id === id ? { ...x, status: 'open', claimedBy: null, claimedPhone: null, claimedEmail: null } : x
    ));
    if (l && l.notifyList && l.notifyList.length) {
      flash(`Reopened — ${l.notifyList.length} waiting. Text them from the card.`);
    } else {
      flash('Reopened.');
    }
  }

  async function submitWaitlist() {
    if (!modalForm.name) {
      flash('Fill in your name.');
      return;
    }
    const listing = listings.find(l => l.id === modal.id);
    const entry = { name: modalForm.name.trim(), phone: digitsOnly(modalForm.phone) };
    const nextNotifyList = [...(listing?.notifyList || []), entry];

    const { error } = await supabase
      .from('listings')
      .update({ notify_list: nextNotifyList })
      .eq('id', modal.id);

    if (error) {
      flash("Couldn't join the waitlist — check your connection.");
      return;
    }

    setListings(listings.map(l =>
      l.id === modal.id ? { ...l, notifyList: nextNotifyList } : l
    ));
    closeModal();
    flash("You're on the waitlist for this spot.");
  }

  const open = sortByClinicDate(listings.filter(l => l.type !== 'want' && l.status === 'open' && !isExpired(l, now)));
  const wanted = sortByClinicDate(listings.filter(l => l.type === 'want' && l.status === 'open' && !isExpired(l, now)));
  const claimed = listings.filter(l => l.status === 'claimed').sort((a,b)=>b.postedAt-a.postedAt);
  const shown = tab === 'open' ? open : tab === 'wanted' ? wanted : claimed;

  return (
    <div style={styles.page}>
      <style>{`
        * { box-sizing: border-box; }
        button { cursor: pointer; font-family: inherit; }
        button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 3px solid #D4E157; outline-offset: 2px; }
        @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
      `}</style>

      <header style={styles.header}>
        <div style={styles.headerInner}>
          <div style={styles.eyebrow}>CARDIO CLASS EXCHANGE</div>
          <h1 style={styles.h1}>Rally</h1>
          <p style={styles.sub}>First come, first served.</p>
        </div>
        <div style={styles.netLine} />
      </header>

      <div style={styles.rulesBox}>
        <div style={styles.rulesTitle}>How to use this board</div>
        <ol style={styles.rulesList}>
          <li>Can't make your clinic? Tap "+ Post a spot," choose "I have a spot to give," and fill it in.</li>
          <li>Need a spot but yours is full? Tap "+ Post a spot" and choose "I'm looking for a spot" instead.</li>
          <li>See something you want? Tap "I'll take it" (or "I have this spot" under Looking For), enter your info, and confirm.</li>
          <li>Confirming a claim tries to auto-open an email to Stacy. If it doesn't pop up, use the "Email Stacy" button on the card instead — some phones block auto-opening email apps.</li>
          <li>Want a heads up the moment a new spot opens? Tap "🔔 Get alerts" and enter your email.</li>
          <li>Want to stop getting alerts? Tap "🔔 Get alerts" again and choose "Unsubscribe instead."</li>
          <li>Check back on Open and Looking For — listings disappear on their own once the clinic starts, no need to remove them yourself.</li>
        </ol>
      </div>

      <div style={styles.rulesBox}>
        <div style={styles.rulesTitle}>House rules</div>
        <ul style={styles.rulesList}>
          <li>Once you claim a spot, <strong>it is your responsibility to email Stacy Brown and cc the person whose spot you're taking</strong> — that's what makes the swap official. Confirming a claim tries to do this automatically; if your email app doesn't open, tap "Email Stacy" on the card to send it manually.</li>
          <li>Please claim spots in the order they were posted (check the queue note on the card).</li>
          <li>Can't make it after all? Reopen or remove your listing ASAP so someone else can grab it.</li>
          <li>Listings disappear on their own once the clinic starts — no need to clean up old posts.</li>
          <li>It's an honor system, no logins — please only edit or remove your own posts.</li>
          <li>This app does not handle money or facilitate the exchange of money.</li>
        </ul>
      </div>

      <div style={styles.controls}>
        <div style={styles.tabs}>
          <button
            onClick={() => setTab('open')}
            style={{...styles.tab, ...(tab==='open'?styles.tabActive:{})}}
          >
            OPEN · {open.length}
          </button>
          <button
            onClick={() => setTab('wanted')}
            style={{...styles.tab, ...(tab==='wanted'?styles.tabActive:{})}}
          >
            LOOKING FOR · {wanted.length}
          </button>
          <button
            onClick={() => setTab('claimed')}
            style={{...styles.tab, ...(tab==='claimed'?styles.tabActive:{})}}
          >
            CLAIMED · {claimed.length}
          </button>
        </div>
        <div style={styles.controlsRight}>
          <button style={styles.subscribeBtn} onClick={() => openModal('subscribe', null)}>
            🔔 Get alerts
          </button>
          <button style={styles.postBtn} onClick={() => { setShowForm(s => !s); setFormError(''); }}>
            {showForm ? 'Cancel' : '+ Post a spot'}
          </button>
        </div>
      </div>

      {showForm && (
        <div style={styles.form}>
          <div style={styles.typeToggle}>
            <button type="button"
              style={{...styles.typeBtn, ...(form.type==='offer'?styles.typeBtnActive:{})}}
              onClick={() => setForm({...form, type: 'offer'})}>
              I have a spot to give
            </button>
            <button type="button"
              style={{...styles.typeBtn, ...(form.type==='want'?styles.typeBtnActiveWant:{})}}
              onClick={() => setForm({...form, type: 'want'})}>
              I'm looking for a spot
            </button>
          </div>
          <div style={styles.formRow}>
            <label style={styles.label}>Clinic *
              <input style={styles.input} placeholder="e.g. Tuesday Cardio Clinic"
                value={form.title} onChange={e=>setForm({...form,title:e.target.value})} />
            </label>
          </div>
          <div style={styles.formRow2}>
            <label style={styles.label}>{form.type === 'want' ? 'Day (leave blank if flexible)' : 'Day *'}
              <input style={styles.input} type="date" value={form.day}
                onChange={e=>setForm({...form,day:e.target.value})} />
            </label>
            <div style={styles.label}>
              <span>{form.type === 'want' ? 'Start time (leave blank if flexible)' : 'Start time *'}</span>
              <div style={styles.timeSelectRow}>
                <select style={styles.timeSelect} value={timeParts.hour12} onChange={e => updateTimePart('hour12', e.target.value)}>
                  <option value="">HH</option>
                  {Array.from({ length: 12 }, (_, i) => String(i + 1)).map(v => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
                <select style={styles.timeSelect} value={timeParts.minute} onChange={e => updateTimePart('minute', e.target.value)}>
                  <option value="">MM</option>
                  <option value="00">00</option>
                  <option value="30">30</option>
                </select>
                <select style={styles.timeSelect} value={timeParts.ampm} onChange={e => updateTimePart('ampm', e.target.value)}>
                  <option value="">--</option>
                  <option value="AM">AM</option>
                  <option value="PM">PM</option>
                </select>
              </div>
            </div>
          </div>
          <div style={styles.formRow}>
            <label style={styles.label}>Your name *
              <input style={styles.input} placeholder="Kristen" value={form.name}
                onChange={e=>setForm({...form,name:e.target.value})} />
            </label>
          </div>
          <label style={styles.label}>Your phone (optional, for texting)
            <input style={styles.input} type="tel" placeholder="(312) 555-0134" value={form.phone}
              onChange={e=>setForm({...form,phone:e.target.value})} />
          </label>
          <label style={styles.label}>Your email *
            <input style={styles.input} type="email" placeholder="kristen@email.com" value={form.email}
              onChange={e=>setForm({...form,email:e.target.value})} />
          </label>
          <label style={styles.label}>Note (optional)
            <textarea style={{...styles.input, height: 60, resize: 'vertical'}} placeholder="Level 4.0+, coach is Marco"
              value={form.note} onChange={e=>setForm({...form,note:e.target.value})} />
          </label>
          {formError && <div style={styles.formErrorText}>{formError}</div>}
          <button type="button" style={styles.submitBtn} onClick={submitListing}>Post to board</button>
        </div>
      )}

      <main style={styles.list}>
        {loading && <div style={styles.empty}>Loading board…</div>}
        {!loading && shown.length === 0 && (
          <div style={styles.empty}>
            {tab === 'open'
              ? "No open spots right now. Be the first to post one."
              : tab === 'wanted'
              ? "No one's looking for a spot right now."
              : "Nothing claimed yet."}
          </div>
        )}
        {!loading && shown.map((l) => {
          const dup = l.status === 'open' ? duplicateRank(l, shown) : null;
          return (
          <article key={l.id} style={styles.card}>
            {dup && (
              <div style={styles.queueTag}>Queue #{dup.rank} of {dup.total} for this time slot — earliest post claims first</div>
            )}
            <div style={styles.cardStrip}>
              <span style={styles.cardTitle}>
                {l.type === 'want' && l.status === 'open' ? 'Looking for: ' : ''}{l.title}
              </span>
              <span style={{
                ...styles.badge,
                ...(l.type === 'want'
                  ? (l.status === 'open' ? styles.badgeWanted : styles.badgeClaimed)
                  : (l.status === 'open' ? styles.badgeOpen : styles.badgeClaimed))
              }}>
                {l.type === 'want'
                  ? (l.status === 'open' ? 'WANTED' : 'FOUND')
                  : (l.status === 'open' ? 'OPEN' : 'TAKEN')}
              </span>
            </div>
            <div style={styles.dashedLine} />
            <div style={styles.cardBody}>
              <div style={styles.meta}>{formatDate(l.day)} · {formatTime(l.time)}</div>
              {l.status === 'open' && (() => {
                const info = claimWindowInfo(l, now);
                if (!info) return null;
                return info.closed ? (
                  <div style={styles.countdownClosed}>Claim window closed — starts soon</div>
                ) : (
                  <div style={styles.countdown}>Claim by: {formatCountdown(info.remaining)} (1 hr before start)</div>
                );
              })()}
              {l.note && <div style={styles.note}>{l.note}</div>}
              <div style={styles.postedBy}>Posted by {l.postedBy}</div>
              {l.status === 'claimed' && (
                <div style={styles.claimedByLine}>Claimed by {l.claimedBy}</div>
              )}
              {l.status === 'claimed' && l.notifyList && l.notifyList.length > 0 && (
                <div style={styles.waitlistBox}>
                  <div style={styles.waitlistTitle}>{l.notifyList.length} waiting for this to open</div>
                  {l.notifyList.map((w, i) => (
                    w.phone
                      ? <a key={i} href={`sms:${w.phone}`} style={styles.waitlistLink}>Text {w.name}</a>
                      : <span key={i} style={styles.waitlistLink}>{w.name} (no phone on file)</span>
                  ))}
                </div>
              )}
            </div>
            <div style={styles.cardActions}>
              {l.status === 'open' ? (
                l.type === 'want' ? (
                  <>
                    <button style={styles.claimBtn} onClick={() => openModal('claim', l.id)}>I have this spot</button>
                    {l.postedPhone && <a href={`sms:${l.postedPhone}`} style={styles.textLink}>Text {l.postedBy}</a>}
                    <button style={styles.textBtn} onClick={() => cancel(l.id)}>Remove</button>
                  </>
                ) : (
                  <>
                    <button style={styles.claimBtn} onClick={() => openModal('claim', l.id)}>I'll take it</button>
                    {l.postedPhone && <a href={`sms:${l.postedPhone}`} style={styles.textLink}>Text {l.postedBy}</a>}
                    <button style={styles.textBtn} onClick={() => cancel(l.id)}>Remove</button>
                  </>
                )
              ) : (
                <>
                  {l.postedPhone && <a href={`sms:${l.postedPhone}`} style={styles.textLink}>Text {l.postedBy}</a>}
                  {l.claimedPhone && <a href={`sms:${l.claimedPhone}`} style={styles.textLink}>Text {l.claimedBy}</a>}
                  <a
                    href={`mailto:${STACY_EMAIL}?cc=${encodeURIComponent(l.type === 'want' ? (l.claimedEmail || '') : (l.postedEmail || ''))}&subject=${encodeURIComponent('Clinic spot claimed: ' + l.title)}&body=${encodeURIComponent(`Hi Stacy,\n\n${l.claimedBy} is taking the spot in "${l.title}" on ${formatDate(l.day)} at ${formatTime(l.time)}, originally posted by ${l.postedBy}.\n\nThanks!`)}`}
                    style={styles.emailLink}
                  >
                    Email Stacy
                  </a>
                  {l.type !== 'want' && (
                    <>
                      <button style={styles.textBtn} onClick={() => openModal('waitlist', l.id)}>Notify me</button>
                      <button style={styles.textBtn} onClick={() => unclaim(l.id)}>Reopen</button>
                    </>
                  )}
                  <button style={styles.textBtn} onClick={() => cancel(l.id)}>Remove</button>
                </>
              )}
            </div>
          </article>
          );
        })}
      </main>

      {modal && (
        <div style={styles.modalOverlay} onClick={closeModal}>
          <div style={styles.modalBox} onClick={e => e.stopPropagation()}>
            {modal.type === 'remove' ? (
              <>
                <div style={styles.modalTitle}>Remove this listing?</div>
                <div style={styles.modalActions}>
                  <button style={styles.modalCancelBtn} onClick={closeModal}>Cancel</button>
                  <button style={styles.modalConfirmBtn} onClick={confirmRemove}>Remove</button>
                </div>
              </>
            ) : modal.type === 'subscribe' ? (
              <div>
                <div style={styles.modalTitle}>
                  {subscribeMode === 'join' ? 'Get notified of new open spots' : 'Unsubscribe from alerts'}
                </div>
                <p style={styles.modalSubtext}>
                  {subscribeMode === 'join'
                    ? "We'll email you whenever someone posts a new open class. No spam, no login."
                    : "Enter the email you signed up with and we'll take you off the list."}
                </p>
                <label style={styles.label}>Your email
                  <input style={styles.input} type="email" autoFocus value={modalForm.email}
                    onChange={e => setModalForm({ ...modalForm, email: e.target.value })} />
                </label>
                <button type="button" style={styles.modeSwitchLink}
                  onClick={() => setSubscribeMode(m => m === 'join' ? 'leave' : 'join')}>
                  {subscribeMode === 'join' ? 'Already signed up? Unsubscribe instead' : 'Not signed up yet? Sign up instead'}
                </button>
                <div style={styles.modalActions}>
                  <button type="button" style={styles.modalCancelBtn} onClick={closeModal}>Cancel</button>
                  <button type="button" style={styles.modalConfirmBtn} onClick={subscribeMode === 'join' ? submitSubscribe : submitUnsubscribe}>
                    {subscribeMode === 'join' ? 'Sign me up' : 'Remove me'}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <div style={styles.modalTitle}>
                  {modal.type === 'claim' ? "You're claiming this spot" : "Join the waitlist"}
                </div>
                <label style={styles.label}>Your name
                  <input style={styles.input} autoFocus value={modalForm.name}
                    onChange={e => setModalForm({ ...modalForm, name: e.target.value })} />
                </label>
                <label style={styles.label}>Your phone (optional)
                  <input style={styles.input} type="tel" value={modalForm.phone}
                    onChange={e => setModalForm({ ...modalForm, phone: e.target.value })} />
                </label>
                {modal.type === 'claim' && (
                  <label style={styles.label}>Your email
                    <input style={styles.input} type="email" value={modalForm.email}
                      onChange={e => setModalForm({ ...modalForm, email: e.target.value })} />
                  </label>
                )}
                <div style={styles.modalActions}>
                  <button type="button" style={styles.modalCancelBtn} onClick={closeModal}>Cancel</button>
                  <button type="button" style={styles.modalConfirmBtn} onClick={modal.type === 'claim' ? submitClaim : submitWaitlist}>
                    {modal.type === 'claim' ? 'Confirm & email Stacy' : 'Join waitlist'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {toast && <div style={styles.toast}>{toast}</div>}
      <a ref={mailtoRef} href="#" target="_blank" rel="noopener noreferrer" style={{ display: 'none' }} aria-hidden="true">Stacy email trigger</a>
    </div>
  );
}

const ink = '#16241C';
const green = '#2E5339';
const chalk = '#F6F4EE';
const ball = '#D4E157';
const blue = '#2B5B84';
const amber = '#D9A441';

const styles = {
  page: { fontFamily: "'Work Sans', 'Segoe UI', system-ui, sans-serif", background: chalk, minHeight: '100vh', color: ink, paddingBottom: 60 },
  header: { background: green, color: chalk, padding: '32px 20px 0', position: 'relative' },
  headerInner: { maxWidth: 640, margin: '0 auto' },
  eyebrow: { fontSize: 12, letterSpacing: '0.18em', color: ball, fontWeight: 700, marginBottom: 8 },
  h1: { fontFamily: "'Arial Narrow', 'Oswald', sans-serif", fontWeight: 800, fontSize: 38, letterSpacing: '0.01em', textTransform: 'uppercase', margin: '0 0 10px' },
  sub: { fontSize: 15, lineHeight: 1.5, maxWidth: 480, paddingBottom: 24, opacity: 0.9, margin: 0 },
  netLine: { height: 6, backgroundImage: `repeating-linear-gradient(90deg, ${chalk} 0 14px, transparent 14px 24px)`, opacity: 0.35 },
  rulesBox: { maxWidth: 600, width: 'calc(100% - 40px)', margin: '20px auto 0', padding: '14px 18px', background: '#fff', border: `1.5px dashed #c8c2b0`, borderRadius: 12 },
  rulesTitle: { fontSize: 11, fontWeight: 800, letterSpacing: '0.1em', color: green, marginBottom: 8 },
  rulesList: { margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: '#3a3f34', lineHeight: 1.4 },
  controls: { maxWidth: 640, margin: '20px auto 0', padding: '0 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  controlsRight: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  subscribeBtn: { background: 'transparent', color: green, border: `2px solid ${green}`, borderRadius: 999, padding: '9px 14px', fontWeight: 700, fontSize: 13 },
  modalSubtext: { fontSize: 12.5, color: '#6b7568', margin: '0 0 6px', lineHeight: 1.4 },
  modeSwitchLink: { background: 'transparent', border: 'none', color: blue, fontSize: 12.5, textDecoration: 'underline', padding: '4px 0', textAlign: 'left' },
  tabs: { display: 'flex', gap: 6 },
  tab: { border: `2px solid ${green}`, background: 'transparent', color: green, borderRadius: 999, padding: '8px 16px', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em' },
  tabActive: { background: green, color: chalk },
  postBtn: { background: ball, color: ink, border: 'none', borderRadius: 999, padding: '10px 18px', fontWeight: 700, fontSize: 14 },
  form: { maxWidth: 640, margin: '18px auto 0', padding: '18px 20px', background: '#fff', border: `2px solid ${green}`, borderRadius: 14, display: 'flex', flexDirection: 'column', gap: 12 },
  typeToggle: { display: 'flex', gap: 8, marginBottom: 4 },
  typeBtn: { flex: 1, border: `2px solid #d8d3c4`, background: '#faf9f5', color: '#6b7568', borderRadius: 10, padding: '10px 8px', fontWeight: 700, fontSize: 12.5 },
  typeBtnActive: { borderColor: green, background: green, color: chalk },
  typeBtnActiveWant: { borderColor: amber, background: amber, color: ink },
  formRow: { display: 'flex' },
  formRow2: { display: 'flex', gap: 12 },
  label: { flex: 1, fontSize: 12, fontWeight: 700, letterSpacing: '0.04em', color: green, display: 'flex', flexDirection: 'column', gap: 4 },
  input: { border: `1.5px solid #cfd6ce`, borderRadius: 8, padding: '9px 10px', fontSize: 15, fontFamily: 'inherit', color: ink },
  timeSelectRow: { display: 'flex', gap: 6 },
  timeSelect: { flex: 1, border: `1.5px solid #cfd6ce`, borderRadius: 8, padding: '9px 6px', fontSize: 15, fontFamily: 'inherit', color: ink, background: '#fff' },
  submitBtn: { background: green, color: chalk, border: 'none', borderRadius: 8, padding: '11px 16px', fontWeight: 700, fontSize: 14, marginTop: 4 },
  formErrorText: { color: '#B04A2E', fontSize: 13, fontWeight: 700 },
  list: { maxWidth: 640, margin: '24px auto 0', padding: '0 20px', display: 'flex', flexDirection: 'column', gap: 16 },
  empty: { textAlign: 'center', color: '#6b7568', fontSize: 14, padding: '40px 0' },
  card: { background: '#fff', borderRadius: 14, overflow: 'hidden', boxShadow: '0 1px 3px rgba(22,36,28,0.12)', border: '1px solid #e6e2d8' },
  queueTag: { fontSize: 10.5, fontWeight: 700, letterSpacing: '0.02em', color: '#8a6d1f', padding: '8px 16px 0', lineHeight: 1.3 },
  cardStrip: { background: green, color: chalk, padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  cardTitle: { fontFamily: "'Arial Narrow', 'Oswald', sans-serif", fontWeight: 700, fontSize: 18, textTransform: 'uppercase', letterSpacing: '0.01em' },
  badge: { fontSize: 11, fontWeight: 800, letterSpacing: '0.05em', borderRadius: 999, padding: '4px 10px', flexShrink: 0 },
  badgeOpen: { background: ball, color: ink },
  badgeClaimed: { background: blue, color: chalk },
  badgeWanted: { background: amber, color: ink },
  dashedLine: { height: 0, borderTop: `2px dashed #d8d3c4`, margin: '0 16px' },
  cardBody: { padding: '14px 16px 4px', display: 'flex', flexDirection: 'column', gap: 6 },
  meta: { fontSize: 14, fontWeight: 600 },
  countdown: { fontSize: 12, fontWeight: 700, color: green },
  countdownClosed: { fontSize: 12, fontWeight: 700, color: '#B04A2E' },
  note: { fontSize: 13.5, color: '#4a5148' },
  postedBy: { fontSize: 12.5, color: '#7a8074', marginTop: 4 },
  claimedByLine: { fontSize: 12.5, color: blue, fontWeight: 700 },
  cardActions: { display: 'flex', gap: 10, padding: '10px 16px 16px', flexWrap: 'wrap', alignItems: 'center' },
  claimBtn: { background: ball, color: ink, border: 'none', borderRadius: 8, padding: '9px 16px', fontWeight: 700, fontSize: 13.5, flex: 1 },
  textBtn: { background: 'transparent', border: 'none', color: '#8a8f83', fontSize: 13, textDecoration: 'underline', padding: '9px 4px' },
  textLink: { color: blue, fontSize: 13.5, fontWeight: 700, textDecoration: 'none', border: `1.5px solid ${blue}`, borderRadius: 999, padding: '7px 14px' },
  emailLink: { color: ink, fontSize: 13.5, fontWeight: 700, textDecoration: 'none', border: `1.5px solid ${ink}`, borderRadius: 999, padding: '7px 14px' },
  waitlistBox: { marginTop: 8, background: '#F2F6F9', border: `1px solid #d8e3ea`, borderRadius: 8, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4 },
  waitlistTitle: { fontSize: 12, fontWeight: 700, color: blue },
  waitlistLink: { fontSize: 13, color: blue, textDecoration: 'underline', width: 'fit-content' },
  toast: { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ink, color: chalk, padding: '10px 18px', borderRadius: 999, fontSize: 13.5, boxShadow: '0 4px 12px rgba(0,0,0,0.25)' },
  modalOverlay: { position: 'fixed', inset: 0, background: 'rgba(22,36,28,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, zIndex: 50 },
  modalBox: { background: '#fff', borderRadius: 14, padding: '20px', width: '100%', maxWidth: 340, display: 'flex', flexDirection: 'column', gap: 12, boxShadow: '0 10px 30px rgba(0,0,0,0.25)' },
  modalTitle: { fontFamily: "'Arial Narrow', 'Oswald', sans-serif", fontWeight: 700, fontSize: 18, textTransform: 'uppercase', color: ink, marginBottom: 2 },
  modalActions: { display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 },
  modalCancelBtn: { background: 'transparent', border: 'none', color: '#8a8f83', fontSize: 14, padding: '9px 10px' },
  modalConfirmBtn: { background: green, color: chalk, border: 'none', borderRadius: 8, padding: '9px 18px', fontWeight: 700, fontSize: 14 },
};
