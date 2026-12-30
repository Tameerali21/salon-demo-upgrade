/* Ruby — "Never Miss a Customer" demo chat engine (salon edition).
   100% client-side. No network calls, no tracking. Works from file:// .
   Leads are persisted to localStorage (simulated owner dashboard).
   Test hooks: ?fast=1 skips delays; window.__maya exposes state + send();
   window.__getLeads/__clearLeads expose and reset the persisted leads. */
(function () {
  'use strict';

  var qs = new URLSearchParams(location.search);
  var FAST = qs.get('fast') === '1';

  /* ---------- business profile (personalizable via ?biz= etc.) ---------- */
  var BIZ = {
    name:    qs.get('biz')     || 'Rosegold & Rye Salon',
    tagline: qs.get('tagline') || 'Hair · Color · Bridal',
    city:    qs.get('city')    || 'Scottsdale, AZ',
    address: qs.get('addr') || qs.get('address') || '4178 N Goldwater Blvd, Scottsdale, AZ 85251',
    phone:   qs.get('phone')   || '(480) 555-0187',
    host: 'Ruby'
  };
  // short ref prefix from the name's initials, e.g. "Rosegold & Rye" -> "RR"
  BIZ.refPrefix = (BIZ.name.split(/\s+/).map(function (w) { return w.charAt(0); }).filter(function (c) { return /[A-Za-z]/.test(c); }).join('').slice(0, 2).toUpperCase()) || 'RR';

  /* apply personalization to the page */
  function personalize() {
    document.querySelectorAll('[data-biz="name"]').forEach(function (el) { el.textContent = BIZ.name; });
    document.querySelectorAll('[data-biz="tagline"]').forEach(function (el) { el.textContent = BIZ.tagline; });
    document.querySelectorAll('[data-biz="city"]').forEach(function (el) { el.textContent = BIZ.city; });
    document.querySelectorAll('[data-biz="address"]').forEach(function (el) { el.textContent = BIZ.address; });
    document.querySelectorAll('[data-biz="phone"]').forEach(function (el) { el.textContent = BIZ.phone; });
    /* tap-to-call must dial the personalized number, not the hardcoded default (fleet QA fix 2026-10-15).
       digits-and-plus-only in the href so a hostile ?phone= param can't smuggle markup/JS. */
    document.querySelectorAll('#call-cta, a[data-biz="phone"]').forEach(function (el) { el.setAttribute('href', 'tel:' + String(BIZ.phone).replace(/[^+\d]/g, '')); });
    document.querySelectorAll('[data-biz="host"]').forEach(function (el) { el.textContent = BIZ.host; });
    document.querySelectorAll('[data-biz="host-initial"]').forEach(function (el) { el.textContent = BIZ.host.charAt(0); });
    /* addr-card heading (fleet pattern: explicit id binding) */
    var ab = document.getElementById('addr-biz');
    if (ab) ab.textContent = BIZ.name;
    document.title = BIZ.name + ' — ' + BIZ.tagline + ' | ' + BIZ.city;
  }
  /* ---------- deep personalization: ?services= ?hours= ----------
     services: pipe-separated REAL service names -> rendered into the services grid (max 8).
     hours: pipe-separated "Day(s): time" pairs -> rendered into the hours table (max 6).
     Graceful fallback: the page keeps its built-in fictional content when a param is absent. */
  function dpEsc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function deepPersonalize() {
    var svc = qs.get('services');
    if (svc) {
      var items = svc.split('|').map(function (s) { return s.trim(); }).filter(function (s) { return s; }).slice(0, 8);
      var grid = document.querySelector('#services .menu-grid, #menu .menu-grid, #rooms .menu-grid, #practice .menu-grid, #services .cards');
      if (grid && items.length) {
        var isCards = grid.classList.contains('cards');
        grid.innerHTML = items.map(function (name) {
          var n = dpEsc(name);
          if (isCards) {
            return '<div class="card"><div class="ico">&#10003;</div><h3>' + n + '</h3>' +
              '<p>Offered at ' + dpEsc(BIZ.name) + ' &mdash; chat below for details &amp; pricing.</p></div>';
          }
          return '<div class="menu-card"><div class="cat">Service</div><h3>' + n + '</h3>' +
            '<p>Offered at ' + dpEsc(BIZ.name) + ' &mdash; ask ' + dpEsc(BIZ.host) + ' below for details &amp; pricing.</p></div>';
        }).join('');
      }
    }
    var hrs = qs.get('hours');
    if (hrs) {
      var rows = hrs.split('|').map(function (s) { return s.trim(); }).filter(function (s) { return s; }).slice(0, 6);
      var table = document.querySelector('table.hours') || document.querySelector('#visit table');
      if (table && rows.length) {
        var chatCell = null;
        Array.prototype.forEach.call(table.rows, function (r) {
          if (/chat/i.test(r.textContent) && r.cells[1]) chatCell = r.cells[1].innerHTML;
        });
        var html = rows.map(function (r) {
          var i = r.indexOf(':');
          var day = (i > 0 ? r.slice(0, i) : r).trim();
          var time = (i > 0 ? r.slice(i + 1) : '').trim();
          return '<tr><td>' + dpEsc(day) + '</td><td>' + dpEsc(time) + '</td></tr>';
        }).join('');
        if (chatCell) html += '<tr><td>Chat with ' + dpEsc(BIZ.host) + '</td><td>' + chatCell + '</td></tr>';
        table.innerHTML = html;
      }
    }
  }


  /* ---------- dom ---------- */
  var panel, msgs, chipsBox, input, bubble, unread, closeBtn;
  var opened = false, autoOpened = false, greeted = false;

  /* conversation state */
  var S = {
    mode: 'idle',          // idle | booking | afterhours | review | quiz | prepquiz | bridalquiz | colorquiz | treatmentquiz | occasionquiz | makeupquiz | lashquiz | extensionsquiz | membershipquiz | eveningquiz
    step: 0,
    booking: {},
    ah: {},
    quiz: {},
    prepquiz: {},
    bridalquiz: {},
    colorquiz: {},
    treatmentquiz: {},
    occasionquiz: {},
    makeupquiz: {},
    lashquiz: {},
    extensionsquiz: {},
    membershipquiz: {},
    eveningquiz: {},
    lastTopic: null
  };

  function $(id) { return document.getElementById(id); }

  function delay(ms) {
    return new Promise(function (res) { setTimeout(res, FAST ? 0 : ms); });
  }

  function scrollDown() { msgs.scrollTop = msgs.scrollHeight; }

  function el(tag, cls, html) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (html !== undefined) d.innerHTML = html;
    return d;
  }

  /* ---------- rendering ---------- */
  function addUser(text) {
    var row = el('div', 'mrow user');
    row.appendChild(el('div', 'bubble', escapeHtml(text)));
    msgs.appendChild(row); scrollDown();
  }

  function addBot(html, opts) {
    var row = el('div', 'mrow bot');
    row.appendChild(el('div', 'mavatar', BIZ.host.charAt(0)));
    var b = el('div', 'bubble', html);
    row.appendChild(b);
    msgs.appendChild(row);
    if (opts && opts.notice) b.classList.add('notice');
    scrollDown();
    return b;
  }

  function addNotice(html) {
    var row = el('div', 'mrow bot');
    row.appendChild(el('div', 'notice', html));
    row.style.maxWidth = '100%';
    msgs.appendChild(row); scrollDown();
  }

  function addDashCard(rows) {
    var row = el('div', 'mrow bot');
    var card = el('div', 'dashcard');
    card.appendChild(el('div', 'dl-head', '&#128203; Saved to your dashboard'));
    rows.forEach(function (r) {
      card.appendChild(el('div', 'dl-row', '<span>' + r[0] + ':</span> <b>' + escapeHtml(r[1]) + '</b>'));
    });
    row.appendChild(card);
    row.style.maxWidth = '100%';
    msgs.appendChild(row); scrollDown();
  }

  function showTyping() {
    var row = el('div', 'mrow bot', '');
    row.id = 'maya-typing-row';
    row.appendChild(el('div', 'mavatar', BIZ.host.charAt(0)));
    var b = el('div', 'bubble typing', '<i></i><i></i><i></i>');
    row.appendChild(b);
    msgs.appendChild(row); scrollDown();
  }
  function hideTyping() {
    var t = $('maya-typing-row');
    if (t) t.remove();
  }

  function setChips(list) {
    chipsBox.innerHTML = '';
    (list || []).forEach(function (c) {
      var btn = el('button', 'chip', c.label);
      btn.type = 'button';
      btn.addEventListener('click', function () { userSays(c.value || c.label, c.silent); });
      chipsBox.appendChild(btn);
    });
    scrollDown();
  }

  function showStars() {
    chipsBox.innerHTML = '';
    var wrap = el('div', 'stars-row');
    for (var i = 1; i <= 5; i++) {
      (function (n) {
        var s = el('button', 'star-btn', '&#11088;');
        s.type = 'button';
        s.setAttribute('aria-label', n + ' star' + (n > 1 ? 's' : ''));
        s.addEventListener('click', function () { pickStars(n); });
        wrap.appendChild(s);
      })(i);
    }
    chipsBox.appendChild(wrap);
    scrollDown();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- tap-to-call (fleet port 2026-10-19) ---------- */
  function callLinkHtml() {
    var href = 'tel:' + String(BIZ.phone).replace(/[^+\d]/g, '');
    return '<a class="call-link" href="' + escapeHtml(href) + '">&#128222; Call ' + escapeHtml(BIZ.phone) + '</a>';
  }

  /* ---------- bot speech ---------- */
  function say(html, chips, opts) {
    showTyping();
    var wait = Math.min(700 + html.length * 6, 1900);
    return delay(wait).then(function () {
      hideTyping();
      addBot(html);
      setChips(chips);
    });
  }

  function sayMany(items) {
    // items: [{html, chips, notice, dash}]
    var p = Promise.resolve();
    items.forEach(function (it) {
      p = p.then(function () {
        showTyping();
        var wait = Math.min(600 + (it.html || '').length * 5, 1700);
        return delay(wait).then(function () {
          hideTyping();
          if (it.dash) { addDashCard(it.dash); }
          else if (it.notice) { addNotice(it.html); }
          else { addBot(it.html); }
          setChips(it.chips);
        });
      });
    });
    return p;
  }

  /* ---------- helpers ---------- */
  function makeRef() {
    var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    var r = '';
    for (var i = 0; i < 5; i++) r += chars.charAt(Math.floor(Math.random() * chars.length));
    return BIZ.refPrefix + '-' + r;
  }

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  /* word-start keyword match (proven 2026-10-03 standard): "anywhere" must not
     trigger the location branch via "where", "foreclosure" must not trip hours
     via "close", "separate my bills" must not trip review via "rate", "recall
     our chat" must not trip the human branch via "call". Prefix keywords like
     'schedul'/'appoint' still match 'schedule'/'appointment'; phrases keep
     word-start match. */
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function has(t) {
    var words = Array.prototype.slice.call(arguments, 1);
    return words.some(function (w) {
      return new RegExp('(^|[^a-z])' + escRe(w)).test(t);
    });
  }

  /* Simulated owner dashboard: leads persist in the browser (localStorage).
     A real client build syncs these to the salon's CRM / booking system. */
  var LEAD_KEY = 'nmc_salon_leads';
  var leads = [];
  try { leads = JSON.parse(localStorage.getItem(LEAD_KEY) || '[]'); } catch (e) { leads = []; }
  function saveLead(l) {
    l.at = new Date().toISOString(); l.biz = BIZ.name;
    leads.push(l);
    try { localStorage.setItem(LEAD_KEY, JSON.stringify(leads)); } catch (e) {}
    renderInbox(); /* keep the prospect-visible inbox panel live */
  }

  /* ---------- captured-leads inbox preview (prospect-visible panel) ----------
     The after-hours card promises "Saved to your dashboard" — this panel makes
     that claim visible on the page. Reads localStorage only, everything escaped. */
  var inboxEls = null;
  function inboxDom() {
    if (!inboxEls) {
      var p = document.getElementById('inbox-panel'),
          l = document.getElementById('inbox-list'),
          t = document.getElementById('inbox-toggle'),
          c = document.getElementById('inbox-count');
      if (!p || !l || !t) return null;
      inboxEls = { panel: p, list: l, toggle: t, count: c };
    }
    return inboxEls;
  }
  function fmtLeadTime(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return iso || '';
      return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    } catch (e) { return iso || ''; }
  }
  function renderInbox() {
    var dom = inboxDom();
    if (!dom) return;
    if (dom.count) dom.count.textContent = String(leads.length);
    if (!leads.length) {
      dom.list.innerHTML = '<div class="inbox-empty"><b>No leads yet</b> &mdash; try the &#127769; 11:42 PM after-hours flow in the chat &mdash; the captured lead will appear right here.</div>';
      return;
    }
    dom.list.innerHTML = leads.slice().reverse().map(function (l) {
      var when = l.at
        ? '<time datetime="' + escapeHtml(l.at) + '">' + escapeHtml(fmtLeadTime(l.at)) + '</time>'
        : '&mdash;';
      var detail = (l.details && l.details !== '\u2014' && l.details !== '-')
        ? '<div class="lead-detail">&ldquo;' + escapeHtml(l.details) + '&rdquo;</div>'
        : '';
      return '<div class="lead-row">' +
        '<span class="lead-name">' + escapeHtml(l.name || '\u2014') + '</span>' +
        '<span class="lead-tag">' + escapeHtml(l.topic || 'Lead') + '</span>' +
        '<span class="lead-phone">' + escapeHtml(l.phone || '\u2014') + '</span>' +
        '<span class="lead-src">' + escapeHtml(l.source || '') + '</span>' +
        '<div class="lead-when">Captured ' + when + '</div>' +
        detail +
        '</div>';
    }).join('');
  }

  /* ---------- intent answers ---------- */
  function hoursHtml() {
    return '<b>Our hours:</b><br>Mon&ndash;Fri &middot; 9 AM &ndash; 7 PM<br>' +
      'Saturday &middot; 9 AM &ndash; 5 PM<br>Sunday &middot; closed<br><br>' +
      'Evening slots book out first &mdash; want me to <b>hold one for you</b>?';
  }

  function servicesHtml() {
    return 'Everything your hair could want, under one golden roof. &#10024;<br><br>' +
      '<b>Most loved:</b><br>&middot; Signature cut &amp; blowout &mdash; from <b>$65</b><br>' +
      '&middot; Balayage &mdash; from <b>$185</b><br>' +
      '&middot; Highlights &mdash; from <b>$145</b><br>' +
      '&middot; Keratin smoothing &mdash; from <b>$225</b><br>' +
      '&middot; Bridal package &mdash; from <b>$295</b><br><br>' +
      'Every color service starts with a <b>free consultation</b> &mdash; zero pressure. What are you dreaming of?';
  }

  function cutHtml() {
    return 'Our <b>Signature Cut &amp; Blowout from $65</b> &mdash; precision cut, wash, and a blowout that actually survives the week. &#9986;<br><br>' +
      'New guests get a <b>free consultation</b> first so the cut fits your face and your routine. Shall I book you in?';
  }

  function colorHtml() {
    return 'Color is our love language. &#127912;<br><br>' +
      '&middot; Full color &mdash; from <b>$95</b><br>' +
      '&middot; Highlights (partial/full) &mdash; from <b>$145</b><br>' +
      '&middot; Balayage &mdash; from <b>$185</b><br><br>' +
      'All with a <b>free consultation</b> &mdash; we map your dream shade before a single foil touches your head. Want me to book you in?';
  }

  function balayageHtml() {
    return 'Balayage from <b>$185</b> &mdash; hand-painted, sun-kissed dimension that <b>grows out soft</b> (no harsh lines, no panic appointments). &#10024;<br><br>' +
      'Our master colorists start every balayage with a <b>free consultation</b>. Shall I book yours?';
  }

  function highlightsHtml() {
    return 'Highlights from <b>$145</b> (partial or full) &mdash; foil-perfect brightness, tailored to your skin tone. &#10024;<br><br>' +
      'Includes a <b>free consultation</b> so we nail the exact shade. Want me to hold a chair for you?';
  }

  function keratinHtml() {
    return 'Keratin Smoothing from <b>$225</b> &mdash; frizz gone for <b>months</b>. Silky, glassy, five-minute mornings. &#127774;<br><br>' +
      'For stressed, over-processed hair, our Deep Repair Ritual from <b>$45</b> rebuilds bonds first. Both start with a <b>free consultation</b>. Book one?';
  }

  function bridalHtml() {
    return 'Bridal is our specialty. &#128141;<br><br>' +
      '<b>Bridal Package from $295</b>: trial + day-of hair for the bride &mdash; champagne on us. Updos &amp; occasion styling from <b>$75</b>.<br><br>' +
      'We book bridal parties up to a year out, and dates go fast. Want a <b>free consultation</b> to start planning?';
  }

  function consultHtml() {
    return 'Yes &mdash; <b>consultations are always free</b>. &#129309;<br><br>' +
      'You&rsquo;ll sit with a real stylist, talk through your hair goals, and leave with an honest plan and exact pricing &mdash; <b>zero pressure, zero charge</b>. Shall I book yours?';
  }

  function defaultChips() {
    return [
      { label: '&#9986; Our services' },
      { label: '&#128197; Book an appointment' },
      { label: '&#127769; After-hours demo' },
      { label: '&#11088; Rate your visit' },
      { label: '&#129522; 60-sec style quiz', value: 'quiz' },
      { label: '&#128203; 60-sec consult-prep quiz', value: 'prep quiz' },
      { label: '&#128141; 60-sec bridal quiz', value: 'bridal quiz' },
      { label: '&#127912; 60-sec color quiz', value: 'color quiz' },
      { label: '&#128486; 60-sec treatment quiz', value: 'treatment quiz' },
      { label: '&#128131; 60-sec occasion quiz', value: 'occasion quiz' },
      { label: '&#128132; 60-sec makeup quiz', value: 'makeup quiz' },
      { label: '&#128065; 60-sec lash quiz', value: 'lash quiz' },
      { label: '&#128135; 60-sec extensions quiz', value: 'extensions quiz' },
      { label: '&#128142; 60-sec membership quiz', value: 'membership quiz' },
      { label: '&#127750; 60-sec evening quiz', value: 'evening quiz' },
      { label: '&#127749; 60-sec morning quiz', value: 'morning quiz' },
      { label: '&#127744; 60-sec texture quiz', value: 'texture quiz' }
    ];
  }

  function greet() {
    greeted = true;
    return say(
      'Hi beautiful! I\'m <b>' + escapeHtml(BIZ.host) + '</b>, ' + escapeHtml(BIZ.name) + '\'s style coordinator. &#10024;<br><br>' +
      'Ask me about <b>cuts</b>, <b>color</b>, <b>keratin</b> or <b>bridal</b> &mdash; or I can <b>book your appointment</b> right now. What can I help with?',
      defaultChips()
    );
  }

  /* ---------- flows ---------- */
  var REASONS = ['Cut & style', 'Balayage', 'Highlights', 'Full color', 'Keratin', 'Bridal', 'Free consultation'];

  function startBooking() {
    S.mode = 'booking'; S.step = 0; S.booking = {};
    return say('Wonderful &mdash; let\'s get you gorgeous. <b>What are you dreaming of?</b>',
      REASONS.map(function (r) { return { label: r }; }));
  }

  function bookingStep(text) {
    var t = text.toLowerCase().trim();
    if (S.step === 0) {
      /* word-start reason detection (house standard) — no indexOf loop */
      var reason = 'Free consultation';
      if (has(t, 'balayage')) reason = 'Balayage';
      if (has(t, 'highlight', 'foil', 'lowlights')) reason = 'Highlights';
      if (has(t, 'keratin', 'smoothing', 'frizz')) reason = 'Keratin';
      if (has(t, 'bridal', 'wedding', 'bride')) reason = 'Bridal';
      if (has(t, 'cut', 'blowout', 'trim', 'style')) reason = 'Cut & style';
      if (has(t, 'color', 'dye')) reason = 'Full color';
      S.booking.reason = reason; S.step = 1;
      return say('<b>' + escapeHtml(reason) + '</b> &mdash; excellent choice. <b>What\'s your name?</b>');
    }
    if (S.step === 1) {
      var name = text.trim();
      if (name.length < 2 || name.length > 40) {
        return say('And your <b>name</b> for the appointment?');
      }
      S.booking.name = name; S.step = 2;
      return say('Lovely to meet you, ' + escapeHtml(cap(name.split(' ')[0])) +
        '! Want a <b>text reminder</b> before your visit? Drop your number &mdash; or skip it.',
        [{ label: 'Skip', value: 'skip' }]);
    }
    if (S.step === 2) {
      var digits = t.replace(/\D/g, '');
      // FIXED validation: digit-less text like "notaphone" must be rejected
      if (t !== 'skip' && digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(or tap Skip)</i>',
          [{ label: 'Skip', value: 'skip' }]);
      }
      if (t !== 'skip') S.booking.phone = text.trim();
      S.step = 3;
      return say('<b>Which day</b> works best for you?',
        [{ label: 'Tomorrow' }, { label: 'Thursday' }, { label: 'Friday' }, { label: 'Saturday' }]);
    }
    if (S.step === 3) {
      var day = 'Friday';
      if (has(t, 'tomorrow', 'today')) day = 'Tomorrow';
      else {
        var dm = t.match(/monday|tuesday|wednesday|thursday|friday|saturday|sunday/);
        if (dm) day = cap(dm[0]);
      }
      S.booking.day = day; S.step = 4;
      return say('<b>' + escapeHtml(day) + '</b> &mdash; perfect. <b>Morning or afternoon</b> &mdash; what time suits you?',
        [{ label: '10:00 AM' }, { label: '12:30 PM' }, { label: '3:00 PM' }, { label: '5:30 PM' }]);
    }
    if (S.step === 4) {
      var tm = t.match(/\d{1,2}(:\d{2})?\s*(am|pm)?/);
      if (!tm) {
        return say('What <b>time</b> should I hold for you? <i>(e.g. 3:00 PM)</i>',
          [{ label: '10:00 AM' }, { label: '3:00 PM' }, { label: '5:30 PM' }]);
      }
      var time = text.trim();
      if (!/am|pm/i.test(time)) time += ' PM';
      var ref = makeRef();
      S.booking.ref = ref;
      var line = '<b>&#9989; You\'re booked!</b><br><br><b>' +
        escapeHtml(S.booking.reason) + '</b> &middot; ' + escapeHtml(S.booking.day) + ' at <b>' + escapeHtml(time) + '</b><br>Guest: <b>' + escapeHtml(S.booking.name) + '</b><br>' +
        'Reference: <span class="ref">' + ref + '</span><br><br>';
      if (S.booking.phone) line += 'We\'ll text your reminder. ';
      line += 'Arrive with clean, dry hair if you can &mdash; we&rsquo;ll take great care of you. Anything else I can help with?<br><br>Prefer to talk it through? ' + callLinkHtml();
      S.mode = 'idle'; S.step = 0;
      return say(line, [{ label: '&#9986; Our services' }, { label: '&#128336; Hours & location' }]);
    }
  }

  function startAfterHours() {
    S.mode = 'afterhours'; S.step = 0; S.ah = {};
    return sayMany([
      {
        notice: true,
        html: '&#127769; <b>It\'s 11:42 PM</b> &mdash; we\'re closed right now, but I\'m ' + escapeHtml(BIZ.host) +
          ', ' + escapeHtml(BIZ.name) + '\'s style coordinator, and I\'m still here. <b>Hair dreams don\'t keep office hours.</b>'
      },
      { html: 'Tell me your <b>name</b> and I\'ll make sure the morning team reaches out first thing &mdash; <b>Saturday chairs go fast</b>.' }
    ]);
  }

  function afterHoursStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      if (t.length < 2 || t.length > 40 || /\d/.test(t)) {
        return say('What <b>name</b> should I save this under?');
      }
      S.ah.name = t; S.step = 1;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> for the morning team to reach you?');
    }
    if (S.step === 1) {
      var digits = t.replace(/\D/g, '');
      // FIXED validation: digit-less text like "notaphone" must be rejected
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.ah.phone = t; S.step = 2;
      return say('Got it. And just between us &mdash; <b>what\'s your hair dream?</b>',
        [{ label: 'Balayage', value: 'Balayage' }, { label: 'Color', value: 'Color' }, { label: 'Keratin', value: 'Keratin' }, { label: 'Skip', value: 'skip' }]);
    }
    if (S.step === 2) {
      S.ah.goal = (t === 'skip') ? 'General inquiry' : t;
      S.mode = 'idle'; S.step = 0;
      saveLead({
        name: S.ah.name,
        phone: S.ah.phone,
        goal: S.ah.goal,
        topic: S.ah.goal,
        details: '\u2014',
        captured: '11:42 PM (after hours)',
        source: 'after-hours demo'
      });
      return sayMany([
        { html: '<b>&#9989; Saved!</b> The morning team will reach out <b>first thing</b> &mdash; Saturday chairs go fast, and now you&rsquo;re first in line. No need to wonder till 9 AM if anyone saw your message.' },
        {
          dash: [
            ['New lead', S.ah.name],
            ['Phone', S.ah.phone],
            ['Hair goal', S.ah.goal],
            ['Captured', '11:42 PM (after hours)']
          ]
        },
        {
          html: 'That\'s the whole point &mdash; <b>every midnight hair-dreamer becomes a morning booking</b>, not a client lost to the salon down the street. Anything else tonight?',
          chips: defaultChips()
        }
      ]);
    }
  }

  function startReview() {
    S.mode = 'review'; S.step = 0;
    return say('We\'d love to hear it &mdash; <b>how was your visit?</b> Tap the stars:').then(function () {
      showStars();
    });
  }

  function pickStars(n) {
    chipsBox.innerHTML = '';
    addUser('\u2B50'.repeat(n));
    if (n === 5) {
      S.mode = 'idle';
      say('You just made our whole team shine! &#128525;<br><br>Would you <b>share that on Google</b>? It genuinely keeps a local salon like ours thriving.',
        [{ label: 'Not now', value: 'not now' }]).then(function () {
          var row = document.querySelector('#maya-msgs .mrow.bot:last-child .bubble');
          if (row) {
            var a = document.createElement('a');
            a.className = 'gbtn'; a.href = 'https://www.google.com/maps'; a.target = '_blank'; a.rel = 'noopener';
            a.textContent = '\u2B50 Leave a Google review';
            row.appendChild(document.createElement('br'));
            row.appendChild(a); scrollDown();
          }
        });
    } else {
      S.mode = 'review'; S.step = 1;
      say('Thank you for being honest &mdash; that\'s how we get better. <b>What could we do better</b> next time?');
    }
  }

  function reviewStep(text) {
    S.mode = 'idle'; S.step = 0;
    /* 1-4 star feedback is private — persisted as a lead, like the dental/med-spa standard */
    saveLead({ name: '(review feedback)', phone: '\u2014', topic: 'Private feedback', details: text.trim(), source: 'review routing' });
    return say('<b>Noted &mdash; truly.</b> Our salon manager will personally follow up on this.<br><br>' +
      'We\'d love a second chance to earn those last stars. Can I book you a free consultation?',
      [{ label: '&#128197; Book an appointment' }, { label: 'No thanks', value: 'no thanks' }]);
  }

  /* ---------- 60-sec style quiz (lead-capture, fleet port 2026-10-24) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, reviews, availability,
     or guarantees — the quiz promises a personalized style consultation plan plus an
     exact written quote AT THE VISIT, never fabricated specifics. */
  var QUIZ_GOALS = ['Fresh cut', 'Blonde & balayage', 'Rich color', 'Low-maintenance', 'Event-ready glam', 'Hair-health reset'];
  var QUIZ_SERVICES = ['Cut & style', 'Balayage', 'Highlights', 'Full color', 'Keratin', 'Bridal'];
  var QUIZ_TIMELINES = ['ASAP', 'This week', 'This month', 'Just exploring'];

  function canonChoice(t, options) {
    var tl = t.toLowerCase();
    for (var i = 0; i < options.length; i++) {
      if (tl === options[i].toLowerCase()) return options[i];
    }
    return t.trim().slice(0, 60); /* free text accepted, length-capped */
  }

  function startQuiz() {
    S.mode = 'quiz'; S.step = 0; S.quiz = {};
    return say('The <b>60-second style quiz!</b> &#129522;<br><br>' +
      'Three quick questions and I&rsquo;ll build your <b>style profile</b> &mdash; then I&rsquo;ll put together a <b>personalized consultation plan</b> for your hair. No spam, no guesswork.<br><br>' +
      '<b>What&rsquo;s your style goal?</b>',
      QUIZ_GOALS.map(function (c) { return { label: c }; }));
  }

  function quizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.quiz.goal = canonChoice(t, QUIZ_GOALS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.quiz.goal) + '</b>. &#10024;<br><br><b>Which service</b> are you most excited about?',
        QUIZ_SERVICES.map(function (c) { return { label: c }; }));
    }
    if (S.step === 1) {
      S.quiz.service = canonChoice(t, QUIZ_SERVICES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.quiz.service) + '</b> it is. &#10024;<br><br><b>When</b> are you thinking of coming in?',
        QUIZ_TIMELINES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 2) {
      S.quiz.timeline = canonChoice(t, QUIZ_TIMELINES); S.step = 3;
      return say('Noted &mdash; <b>' + escapeHtml(S.quiz.timeline) + '</b>. &#10024;<br><br><b>What&rsquo;s your name</b> for the style profile?');
    }
    if (S.step === 3) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the style profile?');
      }
      S.quiz.name = t; S.step = 4;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your consultation plan to?');
    }
    if (S.step === 4) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.quiz.phone = t;
      return finishQuiz();
    }
  }

  function finishQuiz() {
    var q = S.quiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Style quiz — qualified lead',
      details: 'Goal ' + q.goal + ' · Service ' + q.service + ' · Timeline ' + q.timeline,
      source: 'style quiz'
    });
    S.mode = 'idle'; S.step = 0; S.quiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#129522;<br><br>Here&rsquo;s your style profile:' },
      {
        dash: [
          ['Goal', q.goal],
          ['Service', q.service],
          ['Timeline', q.timeline]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized style consultation plan</b> and send it to your number. ' +
          'At your visit the team gives you an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes an appointment</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }


  /* ---------- 60-sec consult-prep quiz (fleet second-quiz port, 2026-10-28) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, before/afters,
     guarantees, or availability — the quiz promises a personalized consultation
     plan built around the visitor's priority, plus what to bring to the first
     visit, never fabricated specifics. */
  var PREP_PRIORS = ['First time here', 'Been before', 'Regular elsewhere'];
  var PREP_PRIORITIES = ['Natural look', 'Bold change', 'Low maintenance', 'Special occasion'];

  function startPrepQuiz() {
    S.mode = 'prepquiz'; S.step = 0; S.prepquiz = {};
    return say('<b>&#128203; The 60-second consult-prep quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>consult-prep profile</b> &mdash; then I&rsquo;ll put together a <b>personalized consultation plan</b> built around what matters most to you, plus what to bring to your first visit. No spam, no guesswork.<br><br>' +
      '<b>First: what&rsquo;s your salon history?</b>',
      PREP_PRIORS.map(function (c) { return { label: c }; }));
  }

  function prepQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.prepquiz.prior = canonChoice(t, PREP_PRIORS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.prepquiz.prior) + '</b>. &#128203;<br><br><b>What matters most</b> for your visit?',
        PREP_PRIORITIES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.prepquiz.priority = canonChoice(t, PREP_PRIORITIES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.prepquiz.priority) + '</b> it is. &#128203;<br><br><b>What&rsquo;s your name</b> for the consult-prep profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the consult-prep profile?');
      }
      S.prepquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your consultation plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.prepquiz.phone = t;
      return finishPrepQuiz();
    }
  }

  function finishPrepQuiz() {
    var q = S.prepquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Consult-prep quiz — qualified lead',
      details: 'Prior ' + q.prior + ' · Priority ' + q.priority,
      source: 'consult-prep quiz'
    });
    S.mode = 'idle'; S.step = 0; S.prepquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128203;<br><br>Here&rsquo;s your consult-prep profile:' },
      {
        dash: [
          ['Prior', q.prior],
          ['Priority', q.priority]
        ]
      },
      {
        html: 'I&rsquo;ll put together a <b>personalized consultation plan</b> built around your priority and send it to your number &mdash; plus what to bring (photos of styles you love, and clean, dry hair if you can), so your first visit is all signal, no guesswork. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a consultation</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec bridal quiz (fleet third-quiz port, 2026-11-02) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, availability,
     dates held, or guarantees — the quiz promises a personalized bridal plan
     built around the party + timeline, sent to the visitor's number, with the
     stylist confirming the actual trial date and an exact written quote AT THE
     TRIAL, never fabricated specifics. */
  var BRIDAL_PARTIES = ['Just me', 'Me + 2-3', 'Me + 4 or more', 'Whole bridal party'];
  var BRIDAL_TIMELINES = ['This month', '1-3 months', '3-6 months', '6+ months away'];

  function startBridalQuiz() {
    S.mode = 'bridalquiz'; S.step = 0; S.bridalquiz = {};
    return say('<b>&#128141; The 60-second bridal quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>bridal profile</b> &mdash; then I&rsquo;ll put together a <b>personalized bridal plan</b> for your big day, plus your trial. No spam, no guesswork.<br><br>' +
      '<b>First: who&rsquo;s getting styled?</b>',
      BRIDAL_PARTIES.map(function (c) { return { label: c }; }));
  }

  function bridalQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.bridalquiz.party = canonChoice(t, BRIDAL_PARTIES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.bridalquiz.party) + '</b>. &#128141;<br><br><b>When&rsquo;s the big day?</b>',
        BRIDAL_TIMELINES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.bridalquiz.timeline = canonChoice(t, BRIDAL_TIMELINES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.bridalquiz.timeline) + '</b> it is. &#128141;<br><br><b>What&rsquo;s your name</b> for the bridal profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the bridal profile?');
      }
      S.bridalquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your bridal plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.bridalquiz.phone = t;
      return finishBridalQuiz();
    }
  }

  function finishBridalQuiz() {
    var q = S.bridalquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Bridal quiz — qualified lead',
      details: 'Party ' + q.party + ' · Timeline ' + q.timeline,
      source: 'bridal quiz'
    });
    S.mode = 'idle'; S.step = 0; S.bridalquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128141;<br><br>Here&rsquo;s your bridal profile:' },
      {
        dash: [
          ['Party', q.party],
          ['Timeline', q.timeline]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized bridal plan</b> built around your party and your timeline and send it to your number. ' +
          'Your stylist confirms the actual trial date with you, and at the trial you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every bride becomes a booked trial</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec color quiz (fleet fourth-quiz port, 2026-11-07) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, before/afters,
     availability, dates held, or guarantees — the quiz promises a personalized
     color plan built around the visitor's goal + maintenance, the stylist
     confirms the actual color slot on the call, and an exact written quote AT
     THE VISIT, never fabricated specifics. */
  var COLOR_GOALS = ['Full color refresh', 'Lived-in balayage', 'Cover greys', 'Bold / vivid color'];
  var COLOR_MAINTENANCE = ['Low maintenance', 'Every 4–6 weeks', 'Every 8+ weeks', 'Not sure yet'];

  function startColorQuiz() {
    S.mode = 'colorquiz'; S.step = 0; S.colorquiz = {};
    return say('<b>&#127912; The 60-second color quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>color profile</b> &mdash; then I&rsquo;ll put together a <b>personalized color plan</b> for your hair. No spam, no guesswork.<br><br>' +
      '<b>What&rsquo;s your color goal?</b>',
      COLOR_GOALS.map(function (c) { return { label: c }; }));
  }

  function colorQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.colorquiz.goal = canonChoice(t, COLOR_GOALS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.colorquiz.goal) + '</b>. &#127912;<br><br><b>How often</b> do you want to maintain it?',
        COLOR_MAINTENANCE.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.colorquiz.maintenance = canonChoice(t, COLOR_MAINTENANCE); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.colorquiz.maintenance) + '</b> it is. &#127912;<br><br><b>What&rsquo;s your name</b> for the color profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the color profile?');
      }
      S.colorquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your color plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.colorquiz.phone = t;
      return finishColorQuiz();
    }
  }

  function finishColorQuiz() {
    var q = S.colorquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Color quiz — qualified lead',
      details: 'Goal ' + q.goal + ' · Maintenance ' + q.maintenance,
      source: 'color quiz'
    });
    S.mode = 'idle'; S.step = 0; S.colorquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127912;<br><br>Here&rsquo;s your color profile:' },
      {
        dash: [
          ['Goal', q.goal],
          ['Maintenance', q.maintenance]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized color plan</b> built around your goal and how often you want to maintain it and send it to your number. ' +
          'Your stylist confirms the actual color slot with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a booked color appointment</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec treatment quiz (fleet fifth-quiz port, 2026-11-12) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, before/afters,
     availability, dates held, or guarantees — the quiz promises a personalized
     treatment plan built around the visitor's goal + treatment, the stylist
     confirms the actual treatment on the call, and an exact written quote AT
     THE VISIT, never fabricated specifics.
     ROUTER AUDIT 2026-11-12: the trigger sits before the color-quiz
     trigger (the membership-quiz trigger sits first among quiz triggers since
     2026-12-15, extensions second) — the chip value 'treatment quiz' contains
     'quiz', so the style quiz's word-start 'quiz' match would otherwise hijack
     it into the style quiz, and it starts with 'treatment', so the keratin
     service branch ('keratin/smoothing/frizz/repair/treatment/bond') would
     otherwise hijack it into keratinHtml() (the real-estate 'buy'/'buyer' bug
     class, 2026-10-20). Q1 chip 'Repair damage' contains 'repair' and Q2 chip
     'Keratin smoothing' contains 'keratin' and 'Scalp treatment' contains
     'treatment' — all safe because the mode dispatch above the router sends
     quiz-mode input to treatmentQuizStep before any branch is checked.
     AUDIT (verified live in the harness, not just asserted):
     bare 'treatment' still reaches keratinHtml(); bare 'keratin'/'frizz'/
     'repair' still reach keratinHtml(); bare 'quiz' still starts the style
     quiz; 'color quiz'/'bridal quiz'/'prep quiz' still start theirs. */
  var TREATMENT_GOALS = ['Smooth frizz', 'Repair damage', 'Deep hydration', 'Healthy scalp'];
  var TREATMENT_TYPES = ['Keratin smoothing', 'Deep conditioning mask', 'Scalp treatment', 'Bond repair'];

  function startTreatmentQuiz() {
    S.mode = 'treatmentquiz'; S.step = 0; S.treatmentquiz = {};
    return say('<b>&#128486; The 60-second treatment quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>treatment profile</b> &mdash; then I&rsquo;ll put together a <b>personalized treatment plan</b> for your hair. No spam, no guesswork.<br><br>' +
      '<b>What&rsquo;s your hair&rsquo;s biggest need right now?</b>',
      TREATMENT_GOALS.map(function (c) { return { label: c }; }));
  }

  function treatmentQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.treatmentquiz.goal = canonChoice(t, TREATMENT_GOALS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.treatmentquiz.goal) + '</b>. &#128486;<br><br><b>Which treatment sounds right for you?</b>',
        TREATMENT_TYPES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.treatmentquiz.type = canonChoice(t, TREATMENT_TYPES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.treatmentquiz.type) + '</b> it is. &#128486;<br><br><b>What&rsquo;s your name</b> for the treatment profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the treatment profile?');
      }
      S.treatmentquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your treatment plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.treatmentquiz.phone = t;
      return finishTreatmentQuiz();
    }
  }

  function finishTreatmentQuiz() {
    var q = S.treatmentquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Treatment quiz — qualified lead',
      details: 'Goal ' + q.goal + ' · Treatment ' + q.type,
      source: 'treatment quiz'
    });
    S.mode = 'idle'; S.step = 0; S.treatmentquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128486;<br><br>Here&rsquo;s your treatment profile:' },
      {
        dash: [
          ['Goal', q.goal],
          ['Treatment', q.type]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized treatment plan</b> built around your goal and the treatment you picked and send it to your number. ' +
          'Your stylist confirms the actual treatment with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a booked treatment appointment</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec occasion quiz (fleet sixth-quiz port, 2026-11-17) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, before/afters,
     availability, dates held, slots held, or guarantees — the quiz promises a
     personalized occasion-glam plan built around the visitor's occasion + when,
     the stylist confirms the actual look and timing on the call, and an exact
     written quote AT THE VISIT, never fabricated specifics.
     ROUTER AUDIT 2026-11-17: the trigger sits before the treatment-quiz
     trigger (the membership-quiz trigger sits first among quiz triggers since
     2026-12-15, extensions second) — the chip value 'occasion quiz'
     contains 'quiz', so the style quiz's word-start 'quiz' match would
     otherwise hijack it into the style quiz, and it starts with 'occasion',
     so the updo service branch ('updo/occasion/prom/styling') would otherwise
     hijack it into the $75 updo info answer (the real-estate 'buy'/'buyer'
     bug class, 2026-10-20). Q1 chip 'Wedding guest' contains 'wedding' and
     Q2 chips are plain dates — all safe because the mode dispatch above the
     router sends quiz-mode input to occasionQuizStep before any branch is
     checked.
     AUDIT (verified live in the harness, not just asserted):
     bare 'occasion'/'prom'/'updo'/'styling' still reach the $75 updo branch;
     bare 'wedding' still reaches the bridal branch; bare 'quiz' still starts
     the style quiz; 'treatment quiz'/'color quiz'/'bridal quiz'/'prep quiz'
     still start theirs. */
  var OCCASION_EVENTS = ['Wedding guest', 'Date night', 'Photoshoot', 'Gala / formal'];
  var OCCASION_TIMES = ['This weekend', 'Next week', 'This month', 'Just exploring'];

  function startOccasionQuiz() {
    S.mode = 'occasionquiz'; S.step = 0; S.occasionquiz = {};
    return say('<b>&#128131; The 60-second occasion quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>occasion profile</b> &mdash; then I&rsquo;ll put together a <b>personalized occasion-glam plan</b> for your big moment. No spam, no guesswork.<br><br>' +
      '<b>What&rsquo;s the occasion?</b>',
      OCCASION_EVENTS.map(function (c) { return { label: c }; }));
  }

  function occasionQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.occasionquiz.occasion = canonChoice(t, OCCASION_EVENTS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.occasionquiz.occasion) + '</b>. &#128131;<br><br><b>When is it?</b>',
        OCCASION_TIMES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.occasionquiz.when = canonChoice(t, OCCASION_TIMES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.occasionquiz.when) + '</b> it is. &#128131;<br><br><b>What&rsquo;s your name</b> for the occasion profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the occasion profile?');
      }
      S.occasionquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your occasion-glam plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.occasionquiz.phone = t;
      return finishOccasionQuiz();
    }
  }

  function finishOccasionQuiz() {
    var q = S.occasionquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Occasion quiz — qualified lead',
      details: 'Occasion ' + q.occasion + ' · When ' + q.when,
      source: 'occasion quiz'
    });
    S.mode = 'idle'; S.step = 0; S.occasionquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128131;<br><br>Here&rsquo;s your occasion profile:' },
      {
        dash: [
          ['Occasion', q.occasion],
          ['When', q.when]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized occasion-glam plan</b> built around your occasion and when it is, and send it to your number. ' +
          'Your stylist confirms the actual look and timing with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a booked occasion appointment</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec makeup quiz (fleet seventh-quiz port, 2026-11-22) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, before/afters,
     availability, dates held, slots held, or guarantees — the quiz promises a
     personalized makeup plan built around the visitor's look + when, the
     stylist confirms the actual look and timing on the call, and an exact
     written quote AT THE VISIT, never fabricated specifics.
     ROUTER AUDIT 2026-11-22 (candidate sweep over all 103 router keywords,
     static scan + live harness probes): candidates hair-care / makeup / lash /
     nail / grooming quiz ALL tie with exactly ONE earlier-branch match — the
     style quiz's word-start 'quiz' match — so the pick was decided on service
     fit + distinctness: makeup is a real salon service (bridal + occasion
     glam) and the only candidate with zero overlap with the six existing
     quizzes (hair-care duplicates treatment; lash/nail/grooming are not in
     the salon's service grid). The trigger sits third among quiz triggers
     (the membership-quiz trigger sits first since 2026-12-15, extensions second, lash third), before the
     occasion-quiz trigger — the chip value 'makeup quiz' contains
     'quiz', so the style quiz's word-start 'quiz' match would otherwise
     hijack it into the style quiz (the real-estate 'buy'/'buyer' bug class,
     2026-10-20). No service branch contains 'makeup'/'lipstick'/'glam', so
     there is no second hijacker. Q1 chips (Everyday natural / Soft glam /
     Bold glam / Photoshoot ready) and Q2 chips (This week / This month / For
     a special event / Just exploring) contain zero router keywords — all safe
     anyway because the mode dispatch above the router sends quiz-mode input
     to makeupQuizStep before any branch is checked.
     AUDIT (verified live in the harness, not just asserted):
     bare 'makeup'/'lipstick'/'glam' trigger nothing (fallback); bare 'quiz'
     still starts the style quiz; 'occasion quiz'/'treatment quiz'/'color
     quiz'/'bridal quiz'/'prep quiz' still start theirs. */
  var MAKEUP_LOOKS = ['Everyday natural', 'Soft glam', 'Bold glam', 'Photoshoot ready'];
  var MAKEUP_TIMES = ['This week', 'This month', 'For a special event', 'Just exploring'];

  function startMakeupQuiz() {
    S.mode = 'makeupquiz'; S.step = 0; S.makeupquiz = {};
    return say('<b>&#128132; The 60-second makeup quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>makeup profile</b> &mdash; then I&rsquo;ll put together a <b>personalized makeup plan</b> for your look. No spam, no guesswork.<br><br>' +
      '<b>What kind of look are you dreaming of?</b>',
      MAKEUP_LOOKS.map(function (c) { return { label: c }; }));
  }

  function makeupQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.makeupquiz.look = canonChoice(t, MAKEUP_LOOKS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.makeupquiz.look) + '</b>. &#128132;<br><br><b>When do you need it?</b>',
        MAKEUP_TIMES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.makeupquiz.when = canonChoice(t, MAKEUP_TIMES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.makeupquiz.when) + '</b> it is. &#128132;<br><br><b>What&rsquo;s your name</b> for the makeup profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the makeup profile?');
      }
      S.makeupquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your makeup plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.makeupquiz.phone = t;
      return finishMakeupQuiz();
    }
  }

  function finishMakeupQuiz() {
    var q = S.makeupquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Makeup quiz — qualified lead',
      details: 'Look ' + q.look + ' · When ' + q.when,
      source: 'makeup quiz'
    });
    S.mode = 'idle'; S.step = 0; S.makeupquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128132;<br><br>Here&rsquo;s your makeup profile:' },
      {
        dash: [
          ['Look', q.look],
          ['When', q.when]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized makeup plan</b> built around your look and when you need it, and send it to your number. ' +
          'Your stylist confirms the actual look and timing with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a booked makeup appointment</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec lash quiz (fleet eighth-quiz port, 2026-12-05) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, before/afters,
     availability, dates held, slots held, or guarantees — the quiz promises a
     personalized lash plan built around the visitor's style + when, the
     stylist confirms the actual look and timing on the call, and an exact
     written quote AT THE VISIT, never fabricated specifics.
     ROUTER AUDIT 2026-12-05 (candidate sweep over all 101 router keywords,
     static scan + live harness probes): candidates lash / nail / grooming
     quiz ALL tie with exactly ONE earlier-branch match — the style quiz's
     word-start 'quiz' match — so the pick was decided on service fit +
     distinctness: lash extensions are a real salon service tightly paired
     with the salon's bridal + occasion glam (brides and occasion guests get
     lashes); nail is a separate service category not in the salon's service
     grid, and grooming is vague for a women's hair salon (brows/waxing scope
     undefined, overlaps hair-care/treatment conceptually). The trigger sits
     third among quiz triggers, after the membership- and extensions-quiz
     triggers (membership sits first since 2026-12-15), before the makeup-quiz
     trigger — the chip value 'lash quiz' contains 'quiz', so the style quiz's word-start
     'quiz' match would otherwise hijack it into the style quiz (the
     real-estate 'buy'/'buyer' bug class, 2026-10-20). No service branch
     contains 'lash'/'lashes'/'extensions', so there is no second hijacker.
     Q1 chips (Classic / Hybrid / Volume / Mega volume) and Q2 chips (This
     week / This month / For a special event / Just exploring) contain zero
     router keywords — all safe anyway because the mode dispatch above the
     router sends quiz-mode input to lashQuizStep before any branch is
     checked.
     AUDIT (verified live in the harness, not just asserted):
     bare 'lash'/'lashes'/'extensions' trigger nothing (fallback); bare
     'quiz' still starts the style quiz; 'makeup quiz'/'occasion quiz'/
     'treatment quiz'/'color quiz'/'bridal quiz'/'prep quiz' still start
     theirs. */
  var LASH_STYLES = ['Classic', 'Hybrid', 'Volume', 'Mega volume'];
  var LASH_TIMES = ['This week', 'This month', 'For a special event', 'Just exploring'];

  function startLashQuiz() {
    S.mode = 'lashquiz'; S.step = 0; S.lashquiz = {};
    return say('<b>&#128065; The 60-second lash quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>lash profile</b> &mdash; then I&rsquo;ll put together a <b>personalized lash plan</b> for your look. No spam, no guesswork.<br><br>' +
      '<b>What lash style are you dreaming of?</b>',
      LASH_STYLES.map(function (c) { return { label: c }; }));
  }

  function lashQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.lashquiz.style = canonChoice(t, LASH_STYLES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.lashquiz.style) + '</b>. &#128065;<br><br><b>When do you need them?</b>',
        LASH_TIMES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.lashquiz.when = canonChoice(t, LASH_TIMES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.lashquiz.when) + '</b> it is. &#128065;<br><br><b>What&rsquo;s your name</b> for the lash profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the lash profile?');
      }
      S.lashquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your lash plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.lashquiz.phone = t;
      return finishLashQuiz();
    }
  }

  function finishLashQuiz() {
    var q = S.lashquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Lash quiz — qualified lead',
      details: 'Style ' + q.style + ' · When ' + q.when,
      source: 'lash quiz'
    });
    S.mode = 'idle'; S.step = 0; S.lashquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128065;<br><br>Here&rsquo;s your lash profile:' },
      {
        dash: [
          ['Style', q.style],
          ['When', q.when]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized lash plan</b> built around your style and when you need it, and send it to your number. ' +
          'Your stylist confirms the actual look and timing with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a booked lash appointment</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec extensions quiz (fleet ninth-quiz port, 2026-12-10) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, outcomes, before/afters,
     availability, dates held, slots held, or guarantees — the quiz promises a
     personalized extensions plan built around the visitor's type + goal, the
     stylist confirms the actual length, blend, and timing on the call, and an
     exact written quote AT THE VISIT, never fabricated specifics.
     ROUTER AUDIT 2026-12-10 (candidate sweep over all router keywords in
     widget.js + index.html, static scan + live harness probes): candidates
     keratin / balayage / blowout / updo / extensions / consultation, plus
     brow / perm / straighten / scalp / ombre / bangs / trim found in the
     salon's page copy — 'extensions quiz' is cleanest: the word 'extensions'
     appears NOWHERE as a router keyword (only in the lash-quiz audit
     comments), so the only earlier-branch match is the style quiz's
     word-start 'quiz' match. 'keratin quiz' is a keratin service-branch
     keyword AND the treatment quiz's Q2 chip 'Keratin smoothing' AND a style
     Q2 service — overlaps treatment + style. 'balayage quiz' is a service
     branch AND the style Q1 chip 'Blonde & balayage', style Q2 'Balayage',
     and color Q1 'Lived-in balayage' — overlaps color + style. 'blowout
     quiz' is a cut service-branch keyword ('cut/blowout/trim/bangs') and a
     booking reason — overlaps style. 'updo quiz' is an updo service-branch
     keyword ('updo/occasion/prom/styling') and occasion-quiz territory —
     overlaps occasion. 'consultation quiz' is the 'consult' service-branch
     keyword and duplicates the consult-prep quiz. 'brow quiz' is not in the
     service grid or page copy (hits are the CSS 'eyebrow' class + 'browser').
     'perm quiz'/'straighten quiz' are router-clean but not in the service
     grid; perm is a dated, brand-misfit service and straightening overlaps
     keratin smoothing. 'scalp quiz' overlaps the treatment quiz ('Healthy
     scalp' goal + 'Scalp treatment' type). 'ombre quiz' is a color-branch
     keyword; 'bangs quiz'/'trim quiz' are cut-branch keywords, too narrow.
     'nail quiz'/'grooming quiz' were already rejected 2026-12-05 (separate
     service category not in the grid / vague scope overlapping treatment).
     The trigger sits second among quiz triggers, after the membership-quiz
     trigger (first since 2026-12-15), before the lash-quiz trigger — the
     chip value 'extensions quiz' contains 'quiz', so the
     style quiz's word-start 'quiz' match would otherwise hijack it into
     the style quiz (the real-estate 'buy'/'buyer' bug class, 2026-10-20).
     No service branch contains 'extensions', so there is no second
     hijacker. Q1 chips (Clip-in / Tape-in / Sew-in / wefts / Fusion) and
     Q2 chips (Longer length / More fullness / Length + fullness / Just
     exploring) contain zero router keywords — all safe anyway because the
     mode dispatch above the router sends quiz-mode input to
     extensionsQuizStep before any branch is checked.
     AUDIT (verified live in the harness, not just asserted):
     bare 'extensions'/'lash extensions' trigger nothing (fallback); bare
     'quiz' still starts the style quiz; 'lash quiz'/'makeup quiz'/
     'occasion quiz'/'treatment quiz'/'color quiz'/'bridal quiz'/'prep
     quiz' still start theirs. */
  var EXTENSIONS_TYPES = ['Clip-in', 'Tape-in', 'Sew-in / wefts', 'Fusion'];
  var EXTENSIONS_GOALS = ['Longer length', 'More fullness', 'Length + fullness', 'Just exploring'];

  function startExtensionsQuiz() {
    S.mode = 'extensionsquiz'; S.step = 0; S.extensionsquiz = {};
    return say('<b>&#128135; The 60-second extensions quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>extensions profile</b> &mdash; then I&rsquo;ll put together a <b>personalized extensions plan</b> for your hair. No spam, no guesswork.<br><br>' +
      '<b>What kind of extensions are you dreaming of?</b>',
      EXTENSIONS_TYPES.map(function (c) { return { label: c }; }));
  }

  function extensionsQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.extensionsquiz.type = canonChoice(t, EXTENSIONS_TYPES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.extensionsquiz.type) + '</b>. &#128135;<br><br><b>What&rsquo;s your main goal?</b>',
        EXTENSIONS_GOALS.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.extensionsquiz.goal = canonChoice(t, EXTENSIONS_GOALS); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.extensionsquiz.goal) + '</b> it is. &#128135;<br><br><b>What&rsquo;s your name</b> for the extensions profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the extensions profile?');
      }
      S.extensionsquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your extensions plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.extensionsquiz.phone = t;
      return finishExtensionsQuiz();
    }
  }

  function finishExtensionsQuiz() {
    var q = S.extensionsquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Extensions quiz — qualified lead',
      details: 'Type ' + q.type + ' · Goal ' + q.goal,
      source: 'extensions quiz'
    });
    S.mode = 'idle'; S.step = 0; S.extensionsquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128135;<br><br>Here&rsquo;s your extensions profile:' },
      {
        dash: [
          ['Type', q.type],
          ['Goal', q.goal]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized extensions plan</b> built around the type and goal you picked and send it to your number. ' +
          'Your stylist confirms the actual length, blend, and timing with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a booked extensions appointment</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec membership quiz (fleet tenth-quiz port, 2026-12-15) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, discounts, perks, savings,
     availability, slots held, or guarantees, and never claims a specific named
     membership plan exists — the quiz promises a personalized membership plan
     built around the visitor's interest + frequency, the team confirms current
     membership options on the call, and an exact written quote AT THE VISIT,
     never fabricated specifics.
     ROUTER AUDIT 2026-12-15 (candidate sweep over widget.js + index.html,
     static scan + live harness probes): 'membership'/'member' appeared NOWHERE
     in widget.js or index.html before this port (0 hits each) and no router branch contains
     them, so the only earlier-branch match for 'membership quiz' is the style
     quiz's word-start 'quiz' match. 'join' hits are only JS .join() calls,
     not router keywords. Rejected: 'wig'/'curly'/'kids'/'head spa'/'facial'/
     'gift'/'holiday' quiz are all router-clean (0 hits) but none is in the
     salon's service grid or page copy (wig/curly/kids/head-spa/facial are
     services this salon does not list; gift/holiday are seasonal promos, not
     a standing lead flow). 'party quiz' hits the bridal quiz's party
     question/chips (7 hits) and overlaps occasion + bridal. Standing
     rejections from 2026-12-10 stand (keratin/balayage/blowout/updo/
     consultation/brow/perm/scalp/ombre/bangs/trim/nail/grooming — service-
     branch keywords and/or overlaps with existing quizzes, see the
     extensions-quiz audit above). Membership wins: a standing, high-intent
     lead flow distinct from all nine existing quizzes. The trigger sits
     FIRST among quiz triggers, before the extensions-quiz trigger — the
     chip value 'membership quiz' contains 'quiz', so the style quiz's
     word-start 'quiz' match would otherwise hijack it into the style quiz
     (the real-estate 'buy'/'buyer' bug class, 2026-10-20). No service
     branch contains 'membership', so there is no second hijacker. Q1 chips
     (Regular refreshes / Shade upkeep / Healthy hair routine / Just
     exploring) and Q2 chips (Weekly / Every 2 weeks / Monthly / Not sure
     yet) contain zero router keywords — all safe anyway because the mode
     dispatch above the router sends quiz-mode input to membershipQuizStep
     before any branch is checked.
     AUDIT (verified live in the harness, not just asserted):
     bare 'membership'/'member'/'join' trigger nothing (fallback); bare
     'quiz' still starts the style quiz; 'extensions quiz'/'lash quiz'/
     'makeup quiz'/'occasion quiz'/'treatment quiz'/'color quiz'/'bridal
     quiz'/'prep quiz' still start theirs. */
  var MEMBERSHIP_INTERESTS = ['Regular refreshes', 'Shade upkeep', 'Healthy hair routine', 'Just exploring'];
  var MEMBERSHIP_FREQUENCIES = ['Weekly', 'Every 2 weeks', 'Monthly', 'Not sure yet'];

  function startMembershipQuiz() {
    S.mode = 'membershipquiz'; S.step = 0; S.membershipquiz = {};
    return say('<b>&#128142; The 60-second membership quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>membership profile</b> &mdash; then I&rsquo;ll put together a <b>personalized membership plan</b> built around how often you love to come in. No spam, no guesswork.<br><br>' +
      '<b>What would you love most from a membership?</b>',
      MEMBERSHIP_INTERESTS.map(function (c) { return { label: c }; }));
  }

  function membershipQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.membershipquiz.interest = canonChoice(t, MEMBERSHIP_INTERESTS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.membershipquiz.interest) + '</b>. &#128142;<br><br><b>How often</b> would you come in?',
        MEMBERSHIP_FREQUENCIES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.membershipquiz.frequency = canonChoice(t, MEMBERSHIP_FREQUENCIES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.membershipquiz.frequency) + '</b> it is. &#128142;<br><br><b>What&rsquo;s your name</b> for the membership profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the membership profile?');
      }
      S.membershipquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your membership plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.membershipquiz.phone = t;
      return finishMembershipQuiz();
    }
  }

  function finishMembershipQuiz() {
    var q = S.membershipquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Membership quiz — qualified lead',
      details: 'Interest ' + q.interest + ' · Frequency ' + q.frequency,
      source: 'membership quiz'
    });
    S.mode = 'idle'; S.step = 0; S.membershipquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128142;<br><br>Here&rsquo;s your membership profile:' },
      {
        dash: [
          ['Interest', q.interest],
          ['Frequency', q.frequency]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized membership plan</b> built around your interest and how often you&rsquo;d come in, and send it to your number. ' +
          'The team confirms the <b>current membership options</b> with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every visitor becomes a regular</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }


  /* ---------- 60-sec evening quiz (lead-capture, fleet eleventh-quiz port 2026-12-20) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, discounts, availability,
     slots held, or guarantees — the quiz promises a personalized evening plan,
     the team confirms current evening options on the call, and an exact
     written quote AT THE VISIT, never fabricated specifics.
     ROUTER AUDIT 2026-12-20 (candidate sweep over widget.js + index.html,
     static scan + live harness probes): 'evening' is NOT a router keyword,
     appears in NO existing quiz Q1 chip and NO booking reason; its only
     pre-port hits were page copy claiming the service ('Evening
     appointments' in the Visit-us card; Mon-Fri hours till 7 PM) and
     hoursHtml ('Evening slots book out first'), plus the greeting phrase
     'good evening' — a phrase match that bare 'evening' cannot trigger and
     that sits after the quiz triggers anyway. So the only earlier-branch
     match for 'evening quiz' is the style quiz's word-start 'quiz'.
     Rejected: highlights (router branch + booking reason 'Highlights' +
     style-quiz service chip — overlaps color/style); first-visit/new-guest
     (prep quiz Q1 'First time here' — duplicates prep); weekend (occasion
     Q2 'This weekend' + Saturday closes 5 PM — overlaps occasion);
     loyalty (router-clean but not in page copy, overlaps membership);
     confidence/glow/makeover/transformation (router-clean but not claimed
     on the page, vague, overlap style/makeup); gloss/toner/shampoo/product/
     home-care (not in service grid/page copy); blonde (style Q1 'Blonde &
     balayage' — overlaps color/style); precision (cut-branch territory,
     overlaps style); parking/champagne (page copy but not a lead-intent
     service). Standing rejections stand: wig/curly/kids/head-spa/facial
     (not in service grid/page copy), gift/holiday (seasonal), party
     (overlaps bridal/occasion), keratin/balayage/blowout/updo/consultation/
     brow/perm/scalp/ombre/bangs/trim/nail/grooming. Evening wins: a
     standing, high-intent after-work lead flow the page itself claims,
     distinct from all ten existing quizzes. The trigger sits FIRST among
     quiz triggers, before the membership-quiz trigger — the chip value
     'evening quiz' contains 'quiz', so the style quiz's word-start 'quiz'
     match would otherwise hijack it (the 2026-10-20 'buy' bug class).
     Alias 'after-work quiz' (hyphenated) is router-clean: it matches
     neither 'after hour'/'after-hour' nor any other keyword. No alias with
     'appointment' — 'appoint' is a booking keyword checked before the
     quiz triggers. Q1 chips (Early evening / Mid-evening / End of day /
     Not sure yet) and Q2 chips (Early in the week / Midweek / Fridays /
     Flexible) contain zero router keywords.
     AUDIT (verified live in the harness, not just asserted):
     bare 'evening'/'after work' trigger nothing (fallback); bare
     'good evening' still reaches the greeting; bare 'quiz' still starts
     the style quiz; 'membership quiz'/'extensions quiz'/'lash quiz'/
     'makeup quiz'/'occasion quiz'/'treatment quiz'/'color quiz'/'bridal
     quiz'/'prep quiz' still start theirs. */
  var EVENING_WINDOWS = ['Early evening', 'Mid-evening', 'End of day', 'Not sure yet'];
  var EVENING_DAYS = ['Early in the week', 'Midweek', 'Fridays', 'Flexible'];

  function startEveningQuiz() {
    S.mode = 'eveningquiz'; S.step = 0; S.eveningquiz = {};
    return say('<b>&#127750; The 60-second evening quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>evening profile</b> &mdash; then I&rsquo;ll put together a <b>personalized evening plan</b> built around when evenings suit you best. No spam, no guesswork.<br><br>' +
      '<b>When do evenings suit you best?</b>',
      EVENING_WINDOWS.map(function (c) { return { label: c }; }));
  }

  function eveningQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.eveningquiz.window = canonChoice(t, EVENING_WINDOWS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.eveningquiz.window) + '</b>. &#127750;<br><br><b>Which days</b> work best for you?',
        EVENING_DAYS.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.eveningquiz.days = canonChoice(t, EVENING_DAYS); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.eveningquiz.days) + '</b> it is. &#127750;<br><br><b>What&rsquo;s your name</b> for the evening profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the evening profile?');
      }
      S.eveningquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your evening plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.eveningquiz.phone = t;
      return finishEveningQuiz();
    }
  }

  function finishEveningQuiz() {
    var q = S.eveningquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Evening quiz — qualified lead',
      details: 'Window ' + q.window + ' · Days ' + q.days,
      source: 'evening quiz'
    });
    S.mode = 'idle'; S.step = 0; S.eveningquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127750;<br><br>Here&rsquo;s your evening profile:' },
      {
        dash: [
          ['Window', q.window],
          ['Days', q.days]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized evening plan</b> built around your window and the days that suit you, and send it to your number. ' +
          'The team confirms the <b>current evening options</b> with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every after-work visitor becomes a regular</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec texture quiz (lead-capture, fleet thirteenth-quiz port 2026-12-30) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, discounts, availability,
     slots held, guarantees, or unclaimed services — the quiz promises a
     personalized texture plan, the team confirms current texture options on
     the call, and an exact written quote AT THE VISIT, never fabricated
     specifics. Texture is a pure preference (how the visitor's hair sits
     today + the finish they love), so it invents no service, product, or
     policy the page does not claim.
     ROUTER AUDIT 2026-12-30 (candidate sweep over widget.js + index.html,
     static scan + live harness probes): 'texture' has ZERO pre-port hits in
     widget.js and index.html, is NOT a router keyword, appears in NO
     existing quiz Q1/Q2 chip and NO booking reason. Rejected: frizz
     (treatment-quiz Q1 chip 'Smooth frizz' overlap + keratin service-branch
     keyword); scalp (treatment chips 'Healthy scalp' / 'Scalp treatment'
     overlap, standing rejection); volume (lash Q1 chips 'Volume' / 'Mega
     volume' overlap); length (extensions Q2 chips 'Longer length' /
     'Length + fullness' overlap); shine (only review-flow copy, vague,
     gloss/glow family standing rejection); curl (curly standing rejection,
     overlaps the texture preference itself); brow/nail/facial (not in the
     service grid or page copy, standing rejections). Texture wins: a
     standing, high-intent preference lead flow distinct from all twelve
     existing quizzes. The trigger sits FIRST among quiz triggers, before
     the morning-quiz trigger — the chip value 'texture quiz' contains
     'quiz', so the style quiz's word-start 'quiz' match would otherwise
     hijack it (the 2026-10-20 'buy' bug class). Alias 'hair texture quiz'
     is router-clean: it matches no other keyword. Q1 chips (Mostly
     straight / Soft waves / Defined curls / Tight coils) and Q2 chips
     (Silky smooth / Bouncy waves / Natural movement / Still deciding)
     contain zero router keywords and are grep-clean pre-port.
     AUDIT (verified live in the harness, not just asserted):
     bare 'texture'/'hair texture' trigger nothing (fallback); bare 'frizz'
     still reaches the keratin service branch; bare 'volume'/'scalp'/
     'length'/'shine' trigger nothing (fallback); bare 'quiz' still starts
     the style quiz; 'morning quiz'/'evening quiz'/'membership quiz'/
     'extensions quiz'/'lash quiz'/'makeup quiz'/'occasion quiz'/'treatment
     quiz'/'color quiz'/'bridal quiz'/'prep quiz' still start theirs. */
  var TEXTURE_TYPES = ['Mostly straight', 'Soft waves', 'Defined curls', 'Tight coils'];
  var TEXTURE_FINISHES = ['Silky smooth', 'Bouncy waves', 'Natural movement', 'Still deciding'];

  function startTextureQuiz() {
    S.mode = 'texturequiz'; S.step = 0; S.texturequiz = {};
    return say('<b>&#127744; The 60-second texture quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>texture profile</b> &mdash; then I&rsquo;ll put together a <b>personalized texture plan</b> built around how your hair sits today and the finish you love. No spam, no guesswork.<br><br>' +
      '<b>How would you describe your hair texture today?</b>',
      TEXTURE_TYPES.map(function (c) { return { label: c }; }));
  }

  function textureQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.texturequiz.texture = canonChoice(t, TEXTURE_TYPES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.texturequiz.texture) + '</b>. &#127744;<br><br><b>Which finish</b> do you love most?',
        TEXTURE_FINISHES.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.texturequiz.finish = canonChoice(t, TEXTURE_FINISHES); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.texturequiz.finish) + '</b> it is. &#127744;<br><br><b>What&rsquo;s your name</b> for the texture profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the texture profile?');
      }
      S.texturequiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your texture plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.texturequiz.phone = t;
      return finishTextureQuiz();
    }
  }

  function finishTextureQuiz() {
    var q = S.texturequiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Texture quiz — qualified lead',
      details: 'Texture ' + q.texture + ' · Finish ' + q.finish,
      source: 'texture quiz'
    });
    S.mode = 'idle'; S.step = 0; S.texturequiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127744;<br><br>Here&rsquo;s your texture profile:' },
      {
        dash: [
          ['Texture', q.texture],
          ['Finish', q.finish]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized texture plan</b> built around your texture and the finish you love, and send it to your number. ' +
          'The team confirms the <b>current texture options</b> with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>a cut and finish planned around your texture</b>, not against it. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-sec morning quiz (lead-capture, fleet twelfth-quiz port 2026-12-25) ----------
     HONESTY (hard rule): Ruby NEVER invents prices, discounts, availability,
     slots held, or guarantees — the quiz promises a personalized morning plan,
     the team confirms current morning options on the call, and an exact
     written quote AT THE VISIT, never fabricated specifics.
     ROUTER AUDIT 2026-12-25 (candidate sweep over widget.js + index.html,
     static scan + live harness probes): the page itself claims mornings
     (Mon–Sat doors open 9 AM; "a midnight balayage question becomes a
     morning appointment" in How-it-works; the booking flow asks "Morning
     or afternoon"); 'morning' is NOT a router keyword, appears in NO
     existing quiz Q1/Q2 chip and NO booking reason; its only other
     pre-port hits are the after-hours "morning team" copy, keratinHtml's
     "five-minute mornings", and the greeting phrase 'good morning' — a
     phrase match that bare 'morning' cannot trigger and that sits after
     the quiz triggers anyway. So the only earlier-branch match for
     'morning quiz' is the style quiz's word-start 'quiz'. Distinct from
     the evening quiz (before-work/first-thing segment vs after-work) and
     from after-hours capture (midnight lead rescue, not morning planning).
     Rejected: schedule ('schedul' is a booking keyword checked BEFORE the
     quiz triggers — 'schedule quiz' would be hijacked into booking);
     afternoon (only the booking time question claims it, weaker page
     support than morning, same time-planning family); golden-hour/calm/
     studio (hero vibe copy, not a lead-intent flow; 'golden-hour' also
     contains the hours-branch keyword 'hour'); lunch/midday/weekday/
     preference/vibe (not in page copy); saturday/weekend (occasion Q2
     'This weekend' — overlaps occasion); quote/pricing (pricing branch +
     style service interest); reminder (booking step, duplicates booking);
     wash/chair (narrow, cut-branch territory); routine/maintenance/
     refresh/regular/shade (membership/color chips — overlap); trial
     (bridal/prep); emergency/midnight (after-hours flow). Standing
     rejections stand: highlights, first-visit/new-guest, loyalty,
     confidence/glow/makeover/transformation, gloss/toner/shampoo/product/
     home-care, blonde, precision, parking/champagne, wig/curly/kids/
     head-spa/facial, gift/holiday, party, keratin/balayage/blowout/updo/
     consultation/brow/perm/scalp/ombre/bangs/trim/nail/grooming, evening/
     membership/extensions/lash/makeup/occasion/prep/bridal/color/
     treatment/style (existing quizzes). Morning wins: a standing,
     high-intent before-work lead flow the page itself claims, distinct
     from all eleven existing quizzes. The trigger sits FIRST among quiz
     triggers, before the evening-quiz trigger — the chip value
     'morning quiz' contains 'quiz', so the style quiz's word-start 'quiz'
     match would otherwise hijack it (the 2026-10-20 'buy' bug class).
     Alias 'before-work quiz' (hyphenated, counterpart to evening's
     'after-work quiz') is router-clean: it matches no other keyword.
     Q1 chips (First thing / Mid-morning / Late morning / Not sure yet)
     and Q2 chips (Weekday mornings / Saturday mornings / Either works /
     Not sure yet) contain zero router keywords.
     AUDIT (verified live in the harness, not just asserted):
     bare 'morning'/'before work' trigger nothing (fallback); bare
     'good morning' still reaches the greeting; bare 'quiz' still starts
     the style quiz; 'evening quiz'/'membership quiz'/'extensions quiz'/
     'lash quiz'/'makeup quiz'/'occasion quiz'/'treatment quiz'/'color
     quiz'/'bridal quiz'/'prep quiz' still start theirs. */
  var MORNING_WINDOWS = ['First thing', 'Mid-morning', 'Late morning', 'Not sure yet'];
  var MORNING_DAYS = ['Weekday mornings', 'Saturday mornings', 'Either works', 'Not sure yet'];

  function startMorningQuiz() {
    S.mode = 'morningquiz'; S.step = 0; S.morningquiz = {};
    return say('<b>&#127749; The 60-second morning quiz!</b><br><br>' +
      'Two quick questions and I&rsquo;ll build your <b>morning profile</b> &mdash; then I&rsquo;ll put together a <b>personalized morning plan</b> built around when mornings suit you best. No spam, no guesswork.<br><br>' +
      '<b>When do mornings suit you best?</b>',
      MORNING_WINDOWS.map(function (c) { return { label: c }; }));
  }

  function morningQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.morningquiz.window = canonChoice(t, MORNING_WINDOWS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.morningquiz.window) + '</b>. &#127749;<br><br><b>Which days</b> work best for you?',
        MORNING_DAYS.map(function (x) { return { label: x }; }));
    }
    if (S.step === 1) {
      S.morningquiz.days = canonChoice(t, MORNING_DAYS); S.step = 2;
      return say('Noted &mdash; <b>' + escapeHtml(S.morningquiz.days) + '</b> it is. &#127749;<br><br><b>What&rsquo;s your name</b> for the morning profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the morning profile?');
      }
      S.morningquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your morning plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.morningquiz.phone = t;
      return finishMorningQuiz();
    }
  }

  function finishMorningQuiz() {
    var q = S.morningquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Morning quiz — qualified lead',
      details: 'Window ' + q.window + ' · Days ' + q.days,
      source: 'morning quiz'
    });
    S.mode = 'idle'; S.step = 0; S.morningquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127749;<br><br>Here&rsquo;s your morning profile:' },
      {
        dash: [
          ['Window', q.window],
          ['Days', q.days]
        ]
      },
      {
        html: 'I&rsquo;ll put together your <b>personalized morning plan</b> built around your window and the days that suit you, and send it to your number. ' +
          'The team confirms the <b>current morning options</b> with you on the call, and at the visit you get an <b>exact written quote</b> before anything starts &mdash; <b>no surprise bills</b>, ever. ' +
          'That&rsquo;s the whole point &mdash; <b>every morning visitor becomes a regular</b>, not a guest lost to the salon down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- main router ---------- */
  function route(text) {
    var t = text.toLowerCase().trim();

    if (S.mode === 'booking') return bookingStep(text);
    if (S.mode === 'afterhours') return afterHoursStep(text);
    if (S.mode === 'quiz') return quizStep(text);
    if (S.mode === 'prepquiz') return prepQuizStep(text);
    if (S.mode === 'bridalquiz') return bridalQuizStep(text);
    if (S.mode === 'colorquiz') return colorQuizStep(text);
    if (S.mode === 'occasionquiz') return occasionQuizStep(text);
    if (S.mode === 'treatmentquiz') return treatmentQuizStep(text);
    if (S.mode === 'makeupquiz') return makeupQuizStep(text);
    if (S.mode === 'lashquiz') return lashQuizStep(text);
    if (S.mode === 'extensionsquiz') return extensionsQuizStep(text);
    if (S.mode === 'membershipquiz') return membershipQuizStep(text);
    if (S.mode === 'eveningquiz') return eveningQuizStep(text);
    if (S.mode === 'morningquiz') return morningQuizStep(text);
    if (S.mode === 'texturequiz') return textureQuizStep(text);
    if (S.mode === 'review' && S.step === 1) return reviewStep(text);

    if (has(t, 'book', 'appoint', 'schedul')) return startBooking();
    if (has(t, 'after hour', 'after-hour', 'closed', 'late night', 'midnight', '11:42')) return startAfterHours();
    if (has(t, 'review', 'rate', 'stars', 'feedback')) return startReview();
    /* 60-sec style quiz: word-start keywords only — audited 2026-10-24 that NO
       salon router keyword starts with 'qui' (91 keywords scanned), so the chip
       value 'quiz' can never be hijacked, and none of the trigger phrases
       word-start-match an existing keyword (the word-start 'buy' prefix bug
       class caught on real-estate, 2026-10-20, does not apply here). */
    /* 60-sec extensions quiz: trigger second among quiz triggers, after the
       membership-quiz trigger (first since 2026-12-15), before the lash-quiz
       trigger — the chip value 'extensions quiz' contains 'quiz',
       so the style quiz's word-start 'quiz' match would otherwise hijack it
       into the style quiz (the real-estate 'buy'/'buyer' bug class,
       2026-10-20). No service branch contains 'extensions', so there is no
       second hijacker.
       AUDIT (verified live in the harness, not just asserted):
       bare 'extensions'/'lash extensions' trigger nothing (fallback); bare
       'quiz' still starts the style quiz; 'lash quiz'/'makeup quiz'/
       'occasion quiz'/'treatment quiz'/'color quiz'/'bridal quiz'/'prep
       quiz' still start theirs. */
    /* 60-sec membership quiz: trigger FIRST among quiz triggers, before the
       extensions-quiz trigger — the chip value 'membership quiz' contains
       'quiz', so the style quiz's word-start 'quiz' match would otherwise
       hijack it into the style quiz (the real-estate 'buy'/'buyer' bug
       class, 2026-10-20). No service branch contains 'membership'/'member',
       so there is no second hijacker.
       AUDIT (verified live in the harness, not just asserted):
       bare 'membership'/'member'/'join' trigger nothing (fallback); bare
       'quiz' still starts the style quiz; 'extensions quiz'/'lash quiz'/
       'makeup quiz'/'occasion quiz'/'treatment quiz'/'color quiz'/'bridal
       quiz'/'prep quiz' still start theirs. */
    /* 60-sec evening quiz: trigger FIRST among quiz triggers, before the
       membership-quiz trigger — the chip value 'evening quiz' contains
       'quiz', so the style quiz's word-start 'quiz' match would otherwise
       hijack it. 'evening' is no router keyword (only the later greeting
       phrase 'good evening', which bare 'evening' cannot trigger), so
       there is no second hijacker. Alias 'after-work quiz' likewise
       matches no earlier keyword.
       AUDIT (verified live in the harness, not just asserted):
       bare 'evening'/'after work' trigger nothing (fallback); bare
       'good evening' still reaches the greeting; bare 'quiz' still starts
       the style quiz; 'membership quiz'/'extensions quiz'/'lash quiz'/
       'makeup quiz'/'occasion quiz'/'treatment quiz'/'color quiz'/'bridal
       quiz'/'prep quiz' still start theirs. */
    /* 60-sec morning quiz: trigger FIRST among quiz triggers, before the
       evening-quiz trigger — the chip value 'morning quiz' contains
       'quiz', so the style quiz's word-start 'quiz' match would otherwise
       hijack it. 'morning' is no router keyword (only the later greeting
       phrase 'good morning', which bare 'morning' cannot trigger), so
       there is no second hijacker. Alias 'before-work quiz' likewise
       matches no earlier keyword.
       AUDIT (verified live in the harness, not just asserted):
       bare 'morning'/'before work' trigger nothing (fallback); bare
       'good morning' still reaches the greeting; bare 'quiz' still starts
       the style quiz; 'evening quiz'/'membership quiz'/'extensions quiz'/
       'lash quiz'/'makeup quiz'/'occasion quiz'/'treatment quiz'/'color
       quiz'/'bridal quiz'/'prep quiz' still start theirs. */
    /* 60-sec texture quiz: trigger FIRST among quiz triggers, before the
       morning-quiz trigger — the chip value 'texture quiz' contains 'quiz',
       so the style quiz's word-start 'quiz' match would otherwise hijack it
       (the real-estate 'buy'/'buyer' bug class, 2026-10-20). 'texture' is
       no router keyword, so there is no second hijacker. Alias 'hair
       texture quiz' likewise matches no earlier keyword.
       AUDIT (verified live in the harness, not just asserted):
       bare 'texture'/'hair texture' trigger nothing (fallback); bare
       'frizz' still reaches the keratin branch; bare 'quiz' still starts
       the style quiz; 'morning quiz'/'evening quiz'/'membership quiz'/
       'extensions quiz'/'lash quiz'/'makeup quiz'/'occasion quiz'/
       'treatment quiz'/'color quiz'/'bridal quiz'/'prep quiz' still start
       theirs. */
    if (has(t, 'texture quiz', 'hair texture quiz')) return startTextureQuiz();
    if (has(t, 'morning quiz', 'before-work quiz')) return startMorningQuiz();
    if (has(t, 'evening quiz', 'after-work quiz')) return startEveningQuiz();
    if (has(t, 'membership quiz')) return startMembershipQuiz();
    if (has(t, 'extensions quiz')) return startExtensionsQuiz();
    /* 60-sec lash quiz: trigger second among quiz triggers, after the
       extensions-quiz trigger, before the makeup-quiz trigger — the chip value 'lash quiz' contains 'quiz',
       so the style quiz's word-start 'quiz' match would otherwise hijack it
       into the style quiz (the real-estate 'buy'/'buyer' bug class,
       2026-10-20). No service branch contains 'lash'/'lashes'/'extensions',
       so there is no second hijacker.
       AUDIT (verified live in the harness, not just asserted):
       bare 'lash'/'lashes'/'extensions' trigger nothing (fallback); bare
       'quiz' still starts the style quiz; 'makeup quiz'/'occasion quiz'/
       'treatment quiz'/'color quiz'/'bridal quiz'/'prep quiz' still start
       theirs. */
    if (has(t, 'lash quiz')) return startLashQuiz();
    /* 60-sec makeup quiz: trigger third among quiz triggers, after the
       lash-quiz trigger (the membership trigger sits first since 2026-12-15) — the chip value 'makeup quiz' contains 'quiz',
       so the style quiz's word-start 'quiz' match would otherwise hijack it
       into the style quiz (the real-estate 'buy'/'buyer' bug class,
       2026-10-20). No service branch contains 'makeup', so there is no
       second hijacker.
       AUDIT (verified live in the harness, not just asserted):
       bare 'makeup'/'lipstick'/'glam' trigger nothing (fallback); bare 'quiz'
       still starts the style quiz; 'occasion quiz'/'treatment quiz'/'color
       quiz'/'bridal quiz'/'prep quiz' still start theirs. */
    if (has(t, 'makeup quiz')) return startMakeupQuiz();
    /* 60-sec occasion quiz: trigger before the treatment-quiz trigger — the chip value 'occasion quiz' contains 'quiz',
       so the style quiz's word-start 'quiz' match would otherwise hijack it
       into the style quiz, and it starts with 'occasion', so the updo service
       branch ('updo/occasion/prom/styling') would otherwise hijack it into
       the $75 updo info answer (the real-estate 'buy'/'buyer' bug class,
       2026-10-20).
       AUDIT (verified live in the harness, not just asserted):
       bare 'occasion'/'prom'/'updo'/'styling' still reach the $75 updo branch;
       bare 'wedding' still reaches the bridal branch; bare 'quiz' still starts
       the style quiz; 'treatment quiz'/'color quiz'/'bridal quiz'/'prep quiz'
       still start theirs. */
    if (has(t, 'occasion quiz')) return startOccasionQuiz();
    /* 60-sec treatment quiz: trigger before the
       color-quiz trigger — the chip value 'treatment quiz' contains 'quiz',
       so the style quiz's word-start 'quiz' match would otherwise hijack it
       into the style quiz, and it starts with 'treatment', so the keratin
       service branch ('keratin/smoothing/frizz/repair/treatment/bond') would
       otherwise hijack it into keratinHtml() (the real-estate 'buy'/'buyer'
       bug class, 2026-10-20).
       AUDIT (verified live in the harness, not just asserted):
       bare 'treatment' still reaches keratinHtml(); bare 'keratin'/'frizz'/
       'repair' still reach keratinHtml(); bare 'quiz' still starts the style
       quiz; 'color quiz'/'bridal quiz'/'prep quiz' still start theirs. */
    if (has(t, 'treatment quiz')) return startTreatmentQuiz();
    /* 60-sec color quiz: trigger FIRST, before the bridal-quiz trigger (and
       therefore before prep/style triggers and the 'color' service branch) —
       the chip value 'color quiz' contains 'quiz', so the style quiz's
       word-start 'quiz' match would otherwise hijack it into the style quiz,
       and it starts with 'color', so the color service branch would otherwise
       hijack it into colorHtml() (the real-estate 'buy'/'buyer' bug class,
       2026-10-20).
       AUDIT (verified live in the harness, not just asserted):
       bare 'color' still reaches colorHtml(); bare 'quiz' still starts the
       style quiz; 'prep quiz' still starts the prep quiz; 'bridal quiz'
       still starts the bridal quiz — all probed in the harness. */
    if (has(t, 'color quiz')) return startColorQuiz();
    /* 60-sec bridal quiz: trigger BEFORE the prep-quiz and style-quiz triggers
       — the chip value 'bridal quiz' contains 'quiz', so the style quiz's
       word-start 'quiz' match would otherwise hijack it into the style quiz,
       and 'bridal' is also a service-branch keyword below (the real-estate
       'buy'/'buyer' bug class, 2026-10-20).
       AUDIT (verified live in the harness, not just asserted):
       bare 'quiz' still starts the style quiz; bare 'prep' triggers nothing;
       bare 'bridal' still reaches the bridal service branch; 'bridal quiz'
       starts the bridal quiz; the style/prep triggers are unchanged. */
    if (has(t, 'bridal quiz')) return startBridalQuiz();
    /* 60-sec consult-prep quiz: trigger BEFORE the style-quiz trigger — the chip
       value 'prep quiz' contains 'quiz', so the style quiz's word-start 'quiz'
       match would otherwise hijack it into the style quiz (the real-estate
       'buy'/'buyer' bug class, 2026-10-20). Bare 'prep' alone triggers nothing. */
    if (has(t, 'prep quiz', 'consult prep quiz', 'consultation prep quiz')) return startPrepQuiz();
    if (has(t, 'quiz', 'style quiz', 'salon quiz', 'find my style', 'match quiz')) return startQuiz();
    if (has(t, 'balayage')) return say(balayageHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'highlight', 'foil', 'lowlights')) return say(highlightsHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'keratin', 'smoothing', 'frizz', 'repair', 'treatment', 'bond')) return say(keratinHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'bridal', 'bride', 'wedding')) return say(bridalHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'cut', 'blowout', 'trim', 'bangs')) return say(cutHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'color', 'dye', 'root', 'ombre', 'ombr')) return say(colorHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'updo', 'occasion', 'prom', 'styling')) return say('Updo &amp; occasion styling from <b>$75</b> &mdash; weddings, galas, date night, hair that photographs beautifully. &#128141;<br><br>Every style starts with a <b>free consultation</b>. Shall I book you in?', [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'consult')) return say(consultHtml(), [{ label: '&#128197; Book an appointment' }]);
    /* location branch runs before service branches (house standard) */
    if (has(t, 'where', 'address', 'location', 'direction', 'park', 'find you')) {
      return say('Find us at <b>' + escapeHtml(BIZ.address) + '</b> &mdash; easy in-and-out in ' + escapeHtml(BIZ.city) + ', free parking right outside. &#128205;<br><br>' + callLinkHtml() + ' &mdash; we\'re happy to help anytime.',
        [{ label: '&#128197; Book an appointment' }]);
    }
    if (has(t, 'hour', 'open', 'close', 'when do you', 'what time')) return say(hoursHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'service', 'offer', 'do you do', 'price list', 'menu')) return say(servicesHtml(), [{ label: '&#128197; Book an appointment' }]);
    if (has(t, 'price', 'cost', 'how much', 'expensive', 'cheap', '$$', 'fee')) return say('Honest pricing, in writing: signature cut &amp; blowout from <b>$65</b>, full color from <b>$95</b>, highlights from <b>$145</b>, balayage from <b>$185</b>, keratin from <b>$225</b>, bridal package from <b>$295</b>. Consultations are <b>always free</b>. &#10024;', [{ label: '&#9986; Our services' }]);
    if (has(t, 'human', 'person', 'real person', 'call you', 'phone number', 'speak to', 'stylist', 'colorist')) return say('Of course &mdash; ' + callLinkHtml() + ' during open hours and a real human picks up. But honestly? I can handle <b>appointments, services, and pricing</b> right here, even at 2 AM. &#128521;', defaultChips());
    if (has(t, 'thank', 'thanks', 'thx', 'great', 'awesome', 'perfect')) return say('Anytime! That\'s what I\'m here for. &#10024;', defaultChips());
    if (has(t, 'bye', 'goodbye', 'see you', 'later')) { S.mode = 'idle'; return say('Stay gorgeous &mdash; see you soon at ' + escapeHtml(BIZ.name) + '! &#10024;'); }
    if (/\b(hi+|hello|hey+|hola|yo)\b/.test(t) || has(t, 'good morning', 'good evening')) return say('Hey hey! &#128075; What can I do for you &mdash; <b>cuts</b>, <b>color</b>, or shall I <b>book your appointment</b>?', defaultChips());
    if (has(t, 'no thanks', 'not now', 'nope', "i'm good", 'im good')) { S.mode = 'idle'; return say('No worries at all! I\'m here whenever you need me. &#10024;', defaultChips()); }

    /* graceful fallback — never dead-ends */
    S.lastTopic = text;
    return say('Great question &mdash; let me have the team confirm that for you. &#128172;<br><br>Meanwhile, can I help with an <b>appointment</b>, our <b>services</b>, or <b>pricing</b>?',
      [{ label: '&#128197; Book an appointment' }, { label: '&#9986; Our services' }, { label: '&#128336; Hours & location' }]);
  }

  function userSays(text, silent) {
    if (!text || !text.trim()) return Promise.resolve();
    text = text.trim();
    setChips([]);
    if (!silent) addUser(text);
    return route(text);
  }

  /* ---------- open / close ---------- */
  function openPanel(silent) {
    opened = true;
    panel.classList.add('open');
    bubble.classList.add('hidden');
    unread.classList.add('hidden');
    if (!greeted && !silent) greet();
  }
  function closePanel() {
    opened = false;
    panel.classList.remove('open');
    bubble.classList.remove('hidden');
  }

  function init() {
    panel = $('maya-panel'); msgs = $('maya-msgs'); chipsBox = $('maya-chips');
    input = $('maya-input'); bubble = $('maya-bubble'); unread = $('maya-unread'); closeBtn = $('maya-close');
    personalize();
    deepPersonalize();

    /* bubble click greets normally; hero CTA passes silent=true to skip straight to booking */
    bubble.addEventListener('click', function () { openPanel(); });
    closeBtn.addEventListener('click', closePanel);
    $('maya-send').addEventListener('click', function () { userSays(input.value); input.value = ''; input.focus(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { userSays(input.value); input.value = ''; }
    });

    /* hero CTA opens widget straight into booking */
    document.querySelectorAll('[data-action="book"]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        openPanel(true); /* silent: goes straight to booking, no greeting */
        setTimeout(function () { if (S.mode === 'idle') startBooking(); }, FAST ? 50 : 600);
      });
    });

    /* proactive nudge — once, ~8s in */
    setTimeout(function () {
      if (!opened && !autoOpened) {
        autoOpened = true;
        unread.classList.remove('hidden');
        bubble.classList.add('hidden');
        panel.classList.add('open');
        opened = true;
        if (!greeted) greet();
      }
    }, FAST ? 600 : 8000);

    /* captured-leads inbox toggle (prospect-visible "Saved to your dashboard") */
    var idom = inboxDom();
    if (idom) {
      renderInbox();
      idom.toggle.addEventListener('click', function () {
        var isHidden = idom.panel.hasAttribute('hidden');
        if (isHidden) { idom.panel.removeAttribute('hidden'); renderInbox(); }
        else { idom.panel.setAttribute('hidden', ''); }
        idom.toggle.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
      });
    }

    /* test hooks */
    window.__maya = {
      BIZ: BIZ, S: S,
      send: function (t) { openPanel(); return userSays(t); },
      open: openPanel, close: closePanel,
      pickStars: pickStars,
      saveLead: saveLead, renderInbox: renderInbox,
      getLeads: function () { return leads; },
      clearLeads: function () { leads = []; try { localStorage.removeItem(LEAD_KEY); } catch (e) {} renderInbox(); }
    };
    window.__getLeads = function () { return leads; };
    window.__clearLeads = function () { leads = []; try { localStorage.removeItem(LEAD_KEY); } catch (e) {} renderInbox(); };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
