
(() => {
  function shiftDate(value, days) {
    var dateValue = new Date(value + 'T00:00:00Z');
    dateValue.setUTCDate(dateValue.getUTCDate() + days);
    return dateValue.toISOString().slice(0, 10);
  }

  function startOfWeek(value) {
    var dateValue = new Date(value + 'T00:00:00Z');
    var day = dateValue.getUTCDay() || 7;
    return shiftDate(value, 1 - day);
  }

  function startOfQuarter(value) {
    var parts = value.split('-');
    var month = Math.floor((Number(parts[1]) - 1) / 3) * 3 + 1;
    return parts[0] + '-' + String(month).padStart(2, '0') + '-01';
  }

  function presetRange(name, today) {
    var year = today.slice(0, 4);
    var monthStart = today.slice(0, 7) + '-01';
    var weekStart = startOfWeek(today);
    var quarterStart = startOfQuarter(today);
    if (name === 'today') return { start: today, end: today };
    if (name === 'yesterday') return { start: shiftDate(today, -1), end: shiftDate(today, -1) };
    if (/^\d+d$/.test(name)) return { start: shiftDate(today, 1 - Number(name.slice(0, -1))), end: today };
    if (name === 'this-week') return { start: weekStart, end: today };
    if (name === 'last-week') return { start: shiftDate(weekStart, -7), end: shiftDate(weekStart, -1) };
    if (name === 'this-month') return { start: monthStart, end: today };
    if (name === 'last-month') {
      var previousMonthEnd = shiftDate(monthStart, -1);
      return { start: previousMonthEnd.slice(0, 7) + '-01', end: previousMonthEnd };
    }
    if (name === 'this-quarter') return { start: quarterStart, end: today };
    if (name === 'last-quarter') {
      var previousQuarterEnd = shiftDate(quarterStart, -1);
      return { start: startOfQuarter(previousQuarterEnd), end: previousQuarterEnd };
    }
    if (name === 'this-year') return { start: year + '-01-01', end: today };
    if (name === 'last-year') return { start: String(Number(year) - 1) + '-01-01', end: String(Number(year) - 1) + '-12-31' };
    throw Error("Unknown reporting preset.");
  }

  const presets = [
    ['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'],
    ['14d', 'Last 14 days'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'],
    ['this-week', 'This week'], ['last-week', 'Last week'], ['this-month', 'This month'],
    ['last-month', 'Last month'], ['this-quarter', 'This quarter'], ['last-quarter', 'Last quarter'],
    ['this-year', 'This year'], ['last-year', 'Last year']
  ];
  const format = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
  const display = date => format.format(new Date(date + 'T00:00:00Z'));
  const label = (from, to) => display(from) + ' – ' + display(to);

  function render(host, data, apply) {
    const { period } = data;
    host.innerHTML = '<div class="live-date-filter"><button type="button" class="live-date-trigger" aria-expanded="false" aria-controls="competition-date-popover"><span class="live-date-calendar" aria-hidden="true">▦</span><span><small>REPORTING PERIOD</small><strong></strong></span><b aria-hidden="true">⌄</b></button>'
      + '<form id="competition-date-popover" class="live-date-popover" hidden><div class="live-date-presets"></div><div class="live-date-main"><div class="live-date-tabs"><span>Reporting period</span></div>'
      + '<div class="live-date-summary"></div><div class="live-date-fields"><label>From<input name="from" type="date" required></label><span aria-hidden="true">→</span><label>To<input name="to" type="date" required></label></div>'
      + '<p class="live-date-help">Dates use the account opening date in UTC.</p><p role="status"></p><footer><button type="button" data-cancel>Cancel</button><button class="primary" type="submit">Apply</button></footer></div></form></div>';
    const trigger = host.querySelector('.live-date-trigger');
    const form = host.querySelector('form');
    const from = form.elements.from, to = form.elements.to;
    const status = form.querySelector('[role=status]');
    let all = period.all;
    for (const input of [from,to]) input.max = data.asOf;
    const showSummary = () => {
      form.querySelector('.live-date-summary').textContent = all ? 'All available competition history'
        : from.value && to.value ? label(from.value,to.value) : 'Select dates';
    };
    const setRange = range => { from.value = range.start; to.value = range.end; showSummary(); };
    const show = open => { form.hidden = !open; trigger.setAttribute('aria-expanded',String(open)); };
    trigger.querySelector('strong').textContent = all ? 'All time' : label(period.start,period.end);
    trigger.addEventListener('click', () => {
      if (!form.hidden) { show(false); return; }
      all = period.all;
      setRange(period);
      status.textContent = '';
      show(true);
    });
    form.querySelector('[data-cancel]').addEventListener('click', () => { show(false); trigger.focus(); });
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape') { show(false); trigger.focus(); }
    });
    form.addEventListener('input', () => { all = false; showSummary(); });
    for (const [name, text] of presets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', () => {
        all = name === 'all';
        const range = all ? { start: period.firstDate, end: data.asOf } : presetRange(name, data.asOf);
        setRange(range);
      });
      form.querySelector('.live-date-presets').append(button);
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (from.value > to.value) { status.textContent = 'From must be before or equal to To.'; return; }
      const button = form.querySelector('[type=submit]');
      button.disabled = true;
      status.textContent = 'Loading competition accounts…';
      const query = new URLSearchParams(all ? {period:'all'} : {from:from.value,to:to.value});
      try {
        await apply(query.toString());
        host.querySelector('.live-date-trigger').focus();
      } catch (error) {
        status.textContent = error.message;
        button.disabled = false;
      }
    });
  }
  window.BICompetitionDates = { render };
})();
