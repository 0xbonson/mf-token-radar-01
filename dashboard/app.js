// Pre-Token Launch Radar dashboard: reads window.RADAR from ../data.js (zero network calls).
// Supports sorting any column, filtering by search/category/chain/watchlist, live-token benchmark,
// transparent score recomputation, and a per-protocol detail drawer with costed farm plans.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var root = document.getElementById('app');

  var state = {
    q: '',
    category: 'all',
    chain: 'all',
    watchlistOnly: false,
    tab: 'pre-token',
    sort: 'implied',
    dir: -1,
    selected: null
  };

  var usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdWhole.format(n);
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'n/a';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  function fmtMult(m) {
    if (m === null || m === undefined || !isFinite(m)) return 'n/a';
    return m.toFixed(2) + 'x';
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // Recomputes implied value in the browser using DATA.model constants for transparent verification.
  function recomputeRow(row, model) {
    var catMult = (row.category && Object.prototype.hasOwnProperty.call(model.category_multiples, row.category))
      ? model.category_multiples[row.category]
      : model.default_category_multiple;
    var chainCount = Math.max(1, (row.chains || []).length);
    var extraChains = Math.min(chainCount - 1, model.spread_chain_cap);
    var perChainM = Math.max(1, row.tvl_usd / chainCount / 1e6);
    var depthScore = Math.min(Math.log10(perChainM), model.spread_depth_cap);
    var spreadMult = model.spread_base + extraChains * model.spread_chain_step + depthScore * model.spread_depth_weight;

    var age = (row.age_days === null || row.age_days === undefined) ? model.unknown_age_days : row.age_days;
    var ageScore = Math.min(Math.max(age, 0), model.persist_age_days) / model.persist_age_days;
    var scaleRatio = Math.max(row.tvl_usd, model.persist_scale_floor_usd) / model.persist_scale_floor_usd;
    var scaleScore = Math.min(Math.max(Math.log10(scaleRatio) / 3, 0), 1);
    var persistMult = model.persist_base + model.persist_age_weight * ageScore + model.persist_scale_weight * scaleScore;

    var rawGrowth = (row.change_7d === null || row.change_7d === undefined) ? 0 : row.change_7d;
    var g = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
    var growthMult = 1 + model.growth_weight * (g / (Math.abs(g) + model.growth_half_life));
    return Math.max(1, Math.round(row.tvl_usd * catMult * spreadMult * persistMult * growthMult));
  }

  // Farm-plan derivation mirrored from lib/model.ts (strictly derived from category, chains, TVL, age).
  function fmtGas(n) {
    return (Math.round(n) === n) ? ('$' + n) : ('$' + n.toFixed(2));
  }
  function assetFor(p, chain) {
    var c = (p.category || '').toLowerCase();
    var ch = (chain || '').toLowerCase();
    if (ch === 'bitcoin' || c.indexOf('btc') >= 0) return 'BTC';
    if (ch === 'bittensor') return 'TAO';
    if (c.indexOf('stak') >= 0) return chain + ' staking asset';
    return 'USDC';
  }
  function gasProfileFor(chain) {
    var c = (chain || 'Ethereum').toLowerCase();
    if (c === 'ethereum') return { setup: 10, weekly: 4, unwind: 8, label: 'Ethereum L1 gas' };
    if (c === 'bitcoin') return { setup: 8, weekly: 3, unwind: 6, label: 'Bitcoin network fee' };
    return { setup: 1, weekly: 0.5, unwind: 1, label: chain + ' network fees' };
  }
  function capitalFor(tvl) {
    if (tvl >= 1e9) return 1000;
    if (tvl >= 250e6) return 500;
    if (tvl >= 50e6) return 250;
    if (tvl >= 15e6) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined || age < 180) return 90;
    if (age < 540) return 60;
    return 45;
  }
  function categoryPlan(p, capital, chain, asset) {
    var c = (p.category || '').toLowerCase();
    var n = p.name;
    var smallStep = Math.max(15, Math.round(capital * 0.2));
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) {
      return {
        entry: 'Supply $' + capital + ' of ' + asset + ' to ' + n + ' on ' + chain + ' and borrow 30%-40% in a correlated stable asset (~3%-7% base APY; mind liquidation and oracle lag).',
        weekly: 'Repay or adjust $' + smallStep + ' of the loan balance once every 7 days on ' + chain + ' to record active borrower history across epochs.',
        unwind: 'Repay the borrowed balance in full, withdraw the $' + capital + ' ' + asset + ' collateral from ' + n + ', and revoke token approvals.'
      };
    }
    if (c.indexOf('dex') >= 0 || c.indexOf('liquidity manager') >= 0) {
      return {
        entry: 'Provide $' + capital + ' of ' + asset + ' liquidity into ' + n + "'s deepest 50/50 or core pool on " + chain + ' (~4%-15% fee APR; watch impermanent loss).',
        weekly: 'Execute a $' + smallStep + ' swap and claim or rebalance pool fees every 7 days so volume and LP duration both register.',
        unwind: 'Remove LP shares on ' + n + ', settle residual tokens back to ' + asset + ' if desired, and keep transaction hashes logged.'
      };
    }
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('index') >= 0) {
      return {
        entry: 'Deposit $' + capital + ' of ' + asset + ' into ' + n + "'s flagship vault on " + chain + ' (~4%-11% variable yield; carries underlying market bad-debt risk).',
        weekly: 'Inspect vault allocation once a week and rotate $' + smallStep + ' into a secondary vault every 14 days to log multi-vault usage.',
        unwind: 'Submit a standard vault redemption (respecting any epoch cooldown) and withdraw ' + asset + ' back to your cold wallet.'
      };
    }
    if (c.indexOf('basis') >= 0 || c.indexOf('stable') >= 0) {
      return {
        entry: 'Mint $' + capital + ' of ' + n + "'s yield-bearing dollar on " + chain + ' and stake it in the savings contract (~6%-14% funding carry; watch depeg risk).',
        weekly: 'Check collateral backing weekly and execute one $' + smallStep + ' mint, stake, or secondary-pool swap every 7-14 days.',
        unwind: 'Initiate unstaking cooldown early, redeem the underlying ' + asset + ' through ' + n + "'s primary mint/redeem contract, and verify settlement."
      };
    }
    if (c.indexOf('rwa') >= 0 || c.indexOf('cedefi') >= 0) {
      return {
        entry: 'Allocate $' + capital + ' of ' + asset + ' into ' + n + "'s tokenized yield instrument on " + chain + ' (~4%-6% T-bill or credit yield; watch issuer redemption delays).',
        weekly: 'Claim or compound accrued yield once every 7-14 days and hold the receipt asset unmoved across weekly snapshots.',
        unwind: 'Queue redemption on ' + n + ' ahead of your target exit date (T+1 to T+3 settlement on RWA rails) and confirm ' + asset + ' receipt.'
      };
    }
    if (c.indexOf('derivative') >= 0 || c.indexOf('leveraged') >= 0) {
      return {
        entry: 'Deposit $' + capital + ' ' + asset + ' margin on ' + n + ' (' + chain + ') and run a 1.5x-2x delta-hedged position (~5%-15% maker/funding range; watch liquidation).',
        weekly: 'Place 2-3 maker limit orders or cycle a $' + smallStep + ' hedged trade each week to accumulate active trading days and open interest.',
        unwind: 'Close all open positions and resting limit orders first, wait for final funding settlement, then withdraw $' + capital + ' margin.'
      };
    }
    if (c.indexOf('prediction') >= 0) {
      return {
        entry: 'Fund $' + capital + ' ' + asset + ' on ' + n + ' (' + chain + ') and split across 2-3 high-liquidity markets via resting limit orders (binary resolution risk).',
        weekly: 'Refresh at least 2 limit orders per week across active markets to build maker volume and repeat-week presence.',
        unwind: 'Cancel open quotes, settle resolved markets or sell positions into the book, and withdraw ' + asset + ' from ' + n + '.'
      };
    }
    if (c.indexOf('stak') >= 0 || c.indexOf('btc') >= 0) {
      return {
        entry: 'Stake or delegate $' + capital + ' of ' + asset + ' through ' + n + ' on ' + chain + ' (~2%-5% staking yield; watch slashing and receipt depeg).',
        weekly: 'Verify active delegation and claim or compound staking rewards every 7-14 days without breaking continuous stake duration.',
        unwind: 'Request unbonding on ' + n + ' (allow 7-21 day queue if native) or exit via a deep liquid pool with <0.3% slippage.'
      };
    }
    if (c.indexOf('bridge') >= 0 || c.indexOf('payment') >= 0) {
      return {
        entry: 'Bridge $' + capital + ' of ' + asset + ' to or from ' + chain + ' via ' + n + ' and keep the bridged balance deployed in a destination ecosystem app.',
        weekly: 'Run one $' + smallStep + ' transfer across a distinct route pair every 7-14 days (pure relayer exposure, no base yield).',
        unwind: 'Bridge funds back to your home chain via ' + n + ' or an official canonical route and verify final settlement.'
      };
    }
    if (c === 'chain') {
      return {
        entry: 'Bridge $' + capital + ' of ' + asset + ' onto ' + n + ' (' + chain + ') and deploy it into a top native DEX or lending pool (~3%-8% base yield; sequencer risk).',
        weekly: 'Submit 2-3 native transactions per week (small swaps, LP adjustments, or transfers) to sustain active-week streaks.',
        unwind: 'Exit native apps back to ' + asset + ', bridge out through ' + n + "'s canonical bridge, and keep a trace of gas spent."
      };
    }
    return {
      entry: 'Deploy $' + capital + ' of ' + asset + ' into ' + n + "'s core product on " + chain + ' (~3%-8% category range; evaluate smart-contract audit scope first).',
      weekly: 'Perform one qualifying on-chain interaction of ~$' + smallStep + ' each week on ' + chain + ' so multiple snapshots record your wallet.',
      unwind: 'Exit the ' + n + ' position back to ' + asset + ', revoke unused token allowances, and archive transaction records.'
    };
  }

  function buildFarmPlan(p) {
    var chain = (p.chains && p.chains.length > 0) ? p.chains[0] : 'Ethereum';
    var capital = capitalFor(p.tvl_usd);
    var hold = holdDaysFor(p.age_days);
    var gas = gasProfileFor(chain);
    var asset = assetFor(p, chain);
    var weeks = Math.max(1, Math.round(hold / 7));
    var totalGas = Math.round((gas.setup + gas.unwind + weeks * gas.weekly) * 10) / 10;
    var plan = categoryPlan(p, capital, chain, asset);
    return {
      capital: capital,
      asset: asset,
      hold: hold,
      totalGas: totalGas,
      chain: chain,
      steps: [
        { text: 'Prepare a dedicated wallet on ' + chain + ' funded with $' + capital + ' in ' + asset + ' plus a $' + Math.ceil(totalGas + 5) + ' gas buffer; keep keys isolated from your main vault.', cost: '$' + capital + ' principal + $' + Math.ceil(totalGas + 5) + ' ' + gas.label, time: '10 min' },
        { text: plan.entry, cost: '$' + capital + ' deployed + ~' + fmtGas(gas.setup) + ' gas', time: '15 min' },
        { text: plan.weekly, cost: '~' + fmtGas(gas.weekly) + '/wk gas', time: '10 min/wk' },
        { text: 'Hold the active position across at least ' + hold + ' days (' + weeks + ' weekly epochs) so retroactive snapshots capture sustained TVL and cadence.', cost: '~' + fmtGas(totalGas) + ' total gas over ' + hold + 'd', time: hold + ' days' },
        { text: plan.unwind + ' Never pay a third-party claim fee, and claim rewards only from the domain published by ' + p.name + '.', cost: '~' + fmtGas(gas.unwind) + ' exit gas; $0 claim', time: '15 min' },
        { text: 'Risk notice: ' + p.name + ' records no token today and may never issue one; points or snapshots can dilute or filter wallets, and implied value is not a payout promise.', cost: 'opportunity cost on $' + capital, time: 'ongoing' }
      ]
    };
  }

  function readUrlState() {
    var search = new URLSearchParams(window.location.search);
    var hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    function pick(k) { return hash.get(k) || search.get(k); }
    if (pick('q')) state.q = pick('q');
    if (pick('category')) state.category = pick('category');
    if (pick('chain')) state.chain = pick('chain');
    if (pick('watchlist') === '1' || pick('watchlist') === 'true') state.watchlistOnly = true;
    if (pick('tab')) state.tab = pick('tab');
    if (pick('sort')) state.sort = pick('sort');
    if (pick('dir')) state.dir = pick('dir') === 'asc' ? 1 : -1;
    if (pick('p')) state.selected = pick('p');
  }

  function syncUrlState() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watchlistOnly) params.set('watchlist', '1');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.dir !== -1) params.set('dir', 'asc');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchlistOnly && r.tier !== 'watchlist') return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'rank') { av = a.rank; bv = b.rank; }
      else if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'category') { av = (a.category || 'Other').toLowerCase(); bv = (b.category || 'Other').toLowerCase(); }
      else if (key === 'chains') { av = (a.chains || []).length; bv = (b.chains || []).length; }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'mult') { av = a.effective_multiple; bv = b.effective_multiple; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function tierBadge(tier) {
    if (tier === 'watchlist') return el('span', { class: 'badge badge-wl', text: 'Watchlist' });
    if (tier === 'above-floor') return el('span', { class: 'badge badge-above', text: 'Above floor' });
    return el('span', { class: 'badge badge-early', text: 'Early <$50M' });
  }

  function renderHeader() {
    return el('header', { class: 'topbar' },
      el('div', { class: 'brand' },
        el('span', { class: 'brand-dot', 'aria-hidden': 'true' }),
        el('span', { class: 'brand-title', text: 'Pre-Token Launch Radar' }),
        el('span', { class: 'brand-sub', text: 'make.fun / ' + DATA.model_version })
      ),
      el('div', { class: 'meta-pills' },
        el('span', { class: 'meta-pill', text: 'Snapshot ' + DATA.as_of }),
        el('span', { class: 'meta-pill', text: 'Watchlist floor ' + fmtUsd(DATA.floor_usd) }),
        el('span', { class: 'meta-pill', text: 'Live tokens separated' })
      )
    );
  }

  function renderHero() {
    return el('section', { class: 'hero' },
      el('div', null,
        el('h1', { text: DATA.board_size + ' pre-token protocols ranked by implied capture value' }),
        el('p', { text: 'Scores every clean pre-token protocol in the DefiLlama snapshot using category fee-capture multiples, multi-chain TVL spread, operational age without a token, and damped 7-day momentum. Implied value is a deterministic model estimate, not a launch promise.' })
      ),
      el('div', { class: 'kpis' },
        el('div', { class: 'kpi' },
          el('div', { class: 'kpi-label', text: 'Watchlist covered' }),
          el('div', { class: 'kpi-val', text: DATA.watchlist_size + '/' + DATA.watchlist_size }),
          el('div', { class: 'kpi-note', text: '100% of >=$50M floor' })
        ),
        el('div', { class: 'kpi' },
          el('div', { class: 'kpi-label', text: 'Pre-token ranked' }),
          el('div', { class: 'kpi-val', text: String(DATA.board_size) }),
          el('div', { class: 'kpi-note', text: DATA.early_size + ' early + ' + DATA.above_floor_non_watchlist + ' expanded' })
        ),
        el('div', { class: 'kpi' },
          el('div', { class: 'kpi-label', text: 'Total implied value' }),
          el('div', { class: 'kpi-val', text: fmtUsd(DATA.total_implied_usd) }),
          el('div', { class: 'kpi-note', text: 'Sum of ranked board' })
        ),
        el('div', { class: 'kpi' },
          el('div', { class: 'kpi-label', text: 'Live benchmark' }),
          el('div', { class: 'kpi-val', text: String(DATA.live_size) }),
          el('div', { class: 'kpi-note', text: 'Trading tokens aside' })
        )
      )
    );
  }

  function renderToolbar(shownCount) {
    var catCounts = {};
    var chainCounts = {};
    DATA.rows.forEach(function (r) {
      var cat = r.category || 'Other';
      catCounts[cat] = (catCounts[cat] || 0) + 1;
      (r.chains || []).forEach(function (c) { chainCounts[c] = (chainCounts[c] || 0) + 1; });
    });
    var cats = Object.keys(catCounts).sort();
    var chains = Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a] || (a < b ? -1 : 1); });

    var tabs = el('div', { class: 'tabs', role: 'group', 'aria-label': 'Dashboard views' },
      el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token board (' + DATA.board_size + ')', onclick: function () { state.tab = 'pre-token'; syncUrlState(); render(); } }),
      el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live-token benchmark (' + DATA.live_size + ')', onclick: function () { state.tab = 'live'; syncUrlState(); render(); } }),
      el('button', { type: 'button', 'aria-pressed': state.tab === 'model' ? 'true' : 'false', text: 'How this board is scored', onclick: function () { state.tab = 'model'; syncUrlState(); render(); } })
    );

    if (state.tab !== 'pre-token') {
      return el('div', { class: 'toolbar' }, tabs);
    }

    var search = el('input', {
      type: 'search', id: 'search-box', placeholder: 'Search name, slug, category, chain...',
      value: state.q, 'aria-label': 'Search protocols'
    });
    search.addEventListener('input', function () { state.q = search.value; syncUrlState(); renderBodyOnly(); });

    var catSel = el('select', { id: 'cat-filter', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories (' + DATA.board_size + ')' }),
      cats.map(function (c) {
        return el('option', { value: c, text: c + ' (' + catCounts[c] + ')', selected: state.category === c ? 'selected' : null });
      })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; syncUrlState(); render(); });

    var chainSel = el('select', { id: 'chain-filter', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (ch) {
        return el('option', { value: ch, text: ch + ' (' + chainCounts[ch] + ')', selected: state.chain === ch ? 'selected' : null });
      })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; syncUrlState(); render(); });

    var wlToggle = el('button', {
      type: 'button',
      class: 'toggle-btn',
      'aria-pressed': state.watchlistOnly ? 'true' : 'false',
      onclick: function () { state.watchlistOnly = !state.watchlistOnly; syncUrlState(); render(); }
    }, el('span', { class: 'dot-wl', 'aria-hidden': 'true' }), 'Watchlist only (' + DATA.watchlist_size + ')');

    var hasFilter = Boolean(state.q.trim()) || state.category !== 'all' || state.chain !== 'all' || state.watchlistOnly;
    var resetBtn = hasFilter ? el('button', {
      type: 'button', class: 'reset-btn', text: 'Reset',
      onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchlistOnly = false; syncUrlState(); render(); }
    }) : null;

    return el('div', { class: 'toolbar' },
      el('div', { class: 'toolbar-top' },
        tabs,
        el('span', { class: 'row-counter', id: 'row-counter', text: shownCount + ' of ' + DATA.board_size + ' pre-token protocols shown' })
      ),
      el('div', { class: 'filters' },
        el('div', { class: 'field field-grow' }, el('label', { for: 'search-box', text: 'Search' }), search),
        el('div', { class: 'field' }, el('label', { for: 'cat-filter', text: 'Category' }), catSel),
        el('div', { class: 'field' }, el('label', { for: 'chain-filter', text: 'Chain' }), chainSel),
        wlToggle,
        resetBtn
      )
    );
  }

  function sortCol(key, label, isRight) {
    var active = state.sort === key;
    var arrow = active ? (state.dir < 0 ? ' ↓' : ' ↑') : '';
    return el('th', { scope: 'col', class: isRight ? 'right' : null },
      el('button', {
        type: 'button',
        'data-active': active ? 'true' : 'false',
        onclick: function () {
          if (state.sort === key) state.dir = -state.dir;
          else { state.sort = key; state.dir = (key === 'name' || key === 'category' || key === 'rank') ? 1 : -1; }
          syncUrlState();
          render();
        }
      }, label + arrow)
    );
  }

  function renderBoardTable(list) {
    var ordered = sortedRows(list);
    if (ordered.length === 0) {
      return el('div', { class: 'card' }, el('div', { class: 'empty-box' },
        el('h2', { text: 'No protocols match your active filters' }),
        el('p', { text: 'Clear the search box, category, chain, or watchlist filter to inspect the ranked board.' }),
        el('button', {
          type: 'button', class: 'btn-primary', text: 'Reset all filters',
          onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchlistOnly = false; syncUrlState(); render(); }
        })
      ));
    }

    var maxVal = DATA.rows.length > 0 ? DATA.rows[0].implied_value_usd : 1;
    var tbody = el('tbody');
    ordered.forEach(function (r) {
      var chains = r.chains || [];
      var primaryChain = chains.length > 0 ? chains[0] : 'Unlisted';
      var extraCount = chains.length > 1 ? chains.length - 1 : 0;
      var growthCls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
      var pctW = Math.max(3, Math.round((r.implied_value_usd / maxVal) * 100));

      tbody.appendChild(el('tr', {
        class: 'clickable',
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'rank-cell', text: '#' + r.rank }),
        el('td', null, el('div', { class: 'proto-cell' },
          el('div', { class: 'proto-top' },
            el('span', { class: 'proto-name', text: r.name }),
            tierBadge(r.tier)
          ),
          el('span', { class: 'proto-slug', text: r.slug })
        )),
        el('td', null, el('div', { class: 'cat-cell' },
          el('span', { text: r.category || 'Other' }),
          el('span', { class: 'cat-mult', text: 'capture ' + fmtMult(r.category_multiple) })
        )),
        el('td', null, el('div', { class: 'chains-cell' },
          el('span', { class: 'chain-tag', text: primaryChain }),
          extraCount > 0 ? el('span', { class: 'chain-more', text: '+' + extraCount }) : null
        )),
        el('td', { class: 'num right', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num right ' + growthCls, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num right', text: fmtAge(r.age_days) }),
        el('td', { class: 'num right', text: fmtMult(r.effective_multiple) }),
        el('td', { class: 'right' }, el('div', { class: 'val-wrap' },
          el('div', { class: 'val-bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + pctW + '%' })),
          el('span', { class: 'val-usd', text: fmtUsd(r.implied_value_usd) })
        ))
      ));
    });

    return el('div', { class: 'card' },
      el('div', { class: 'table-scroll' },
        el('table', null,
          el('caption', { text: 'Click any row to inspect the factor-by-factor value breakdown and its 6-step farm plan.' }),
          el('thead', null, el('tr', null,
            sortCol('rank', 'Rank', false),
            sortCol('name', 'Protocol', false),
            sortCol('category', 'Category', false),
            sortCol('chains', 'Chains', false),
            sortCol('tvl', 'TVL', true),
            sortCol('growth', '7d', true),
            sortCol('age', 'Age', true),
            sortCol('mult', 'Eff. Mult', true),
            sortCol('implied', 'Implied Value', true)
          )),
          tbody
        )
      )
    );
  }

  function renderLiveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r, idx) {
      var growthCls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
      var chains = r.chains || [];
      tbody.appendChild(el('tr', null,
        el('td', { class: 'rank-cell', text: String(idx + 1) }),
        el('td', null, el('div', { class: 'proto-cell' },
          el('div', { class: 'proto-top' },
            el('span', { class: 'proto-name', text: r.name }),
            r.symbol ? el('span', { class: 'badge badge-live', text: r.symbol }) : null
          ),
          el('span', { class: 'proto-slug', text: r.slug })
        )),
        el('td', { text: r.category || 'Other' }),
        el('td', null, el('div', { class: 'chains-cell' },
          el('span', { class: 'chain-tag', text: chains[0] || 'Unlisted' }),
          chains.length > 1 ? el('span', { class: 'chain-more', text: '+' + (chains.length - 1) }) : null
        )),
        el('td', { class: 'num right', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num right', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num right', text: r.mcap_tvl_ratio !== null ? r.mcap_tvl_ratio.toFixed(2) + 'x' : 'n/a' }),
        el('td', { class: 'num right ' + growthCls, text: fmtPct(r.change_7d) })
      ));
    });

    return el('div', { class: 'card' },
      el('div', { class: 'table-scroll' },
        el('table', null,
          el('caption', { text: 'Live-token protocols set aside from the pre-token ranking, ordered by observed market capitalization for multiple comparison.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: '#' }),
            el('th', { scope: 'col', text: 'Protocol & Ticker' }),
            el('th', { scope: 'col', text: 'Category' }),
            el('th', { scope: 'col', text: 'Chains' }),
            el('th', { scope: 'col', class: 'right', text: 'TVL' }),
            el('th', { scope: 'col', class: 'right', text: 'Market Cap' }),
            el('th', { scope: 'col', class: 'right', text: 'MCap / TVL' }),
            el('th', { scope: 'col', class: 'right', text: '7d' })
          )),
          tbody
        )
      )
    );
  }

  function renderModelView() {
    var m = DATA.model;
    var catEntries = Object.keys(m.category_multiples).sort(function (a, b) {
      return m.category_multiples[b] - m.category_multiples[a] || (a < b ? -1 : 1);
    });

    return el('section', { class: 'model-grid' },
      el('div', { class: 'model-card' },
        el('h2', { text: 'How this board is scored (' + DATA.model_version + ')' }),
        el('p', { class: 'drawer-sub', text: 'Every pre-token protocol is scored identically from the snapshot fields alone. Zero protocol names are special-cased.' }),
        el('div', { class: 'formula-box' },
          'implied_value_usd = max(1, round(\n' +
          '  tvl_usd\n' +
          '  x category_multiple(category)\n' +
          '  x spread_mult(chains.length, tvl_usd / chains.length)\n' +
          '  x persist_mult(age_days, tvl_usd)\n' +
          '  x growth_mult(change_7d)\n' +
          '))'
        ),
        el('div', { class: 'factor-list' },
          el('div', { class: 'factor-item' },
            el('b', { text: '1. Category capture multiple (0.14x to 0.50x)' }),
            el('p', { text: 'Protocol economics vary by vertical: perps, prediction markets, chains, and DEXs monetize fee flow directly (0.40x-0.50x), while risk curators and restaked wrappers earn thinner basis-point spreads on large TVL (0.14x-0.20x). Unmapped categories use ' + m.default_category_multiple + 'x.' })
          ),
          el('div', { class: 'factor-item' },
            el('b', { text: '2. Multi-chain spread & depth (' + m.spread_base + ' + ' + m.spread_chain_step + '*min(chains-1,' + m.spread_chain_cap + ') + ' + m.spread_depth_weight + '*min(log10(TVL_per_chain_$M),' + m.spread_depth_cap + '))' }),
            el('p', { text: 'TVL distributed across up to ' + (m.spread_chain_cap + 1) + ' chains signals durable multi-ecosystem demand, tempered by log10 liquidity depth per chain so thin fragmented pools are not over-rewarded.' })
          ),
          el('div', { class: 'factor-item' },
            el('b', { text: '3. Pre-token persistence (' + m.persist_base + ' + ' + m.persist_age_weight + '*min(age,' + m.persist_age_days + ')/' + m.persist_age_days + ' + ' + m.persist_scale_weight + '*scale_log)' }),
            el('p', { text: 'Combines operating days since listed_at (unknown uses ' + m.unknown_age_days + 'd) up to 3 years with log-scale TVL above $5M. Long-running pre-token protocols command higher launch weight.' })
          ),
          el('div', { class: 'factor-item' },
            el('b', { text: '4. Damped 7-day momentum (1 + ' + m.growth_weight + ' * g / (|g| + ' + m.growth_half_life + '))' }),
            el('p', { text: 'Clamps change_7d to [' + m.growth_floor + '%, +' + m.growth_cap + '%] and applies hyperbolic saturation (half-life ' + m.growth_half_life + '%) so single-week spikes or outflows shift value smoothly (~0.89x to 1.13x) without distorting the board.' })
          )
        )
      ),
      el('div', { class: 'model-card' },
        el('h2', { text: 'Category TVL-capture multiples' }),
        el('p', { class: 'drawer-sub', text: 'Base multiple applied to tvl_usd before spread, persistence, and momentum factors.' }),
        el('table', { class: 'mult-table' },
          el('thead', null, el('tr', null, el('th', { text: 'Category' }), el('th', { class: 'right', text: 'Multiple' }))),
          el('tbody', null, catEntries.map(function (cat) {
            return el('tr', null, el('td', { text: cat }), el('td', { class: 'num right', text: m.category_multiples[cat].toFixed(2) + 'x' }));
          }))
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'drawer', id: 'detail-drawer', 'aria-labelledby': 'drawer-title' });
  dialog.addEventListener('close', function () {
    if (state.selected !== null) {
      state.selected = null;
      syncUrlState();
      updateSelectedHighlight();
    }
  });
  dialog.addEventListener('click', function (e) {
    if (e.target === dialog) dialog.close();
  });

  function updateSelectedHighlight() {
    var rows = root.querySelectorAll('tbody tr.clickable');
    for (var i = 0; i < rows.length; i++) {
      var slugEl = rows[i].querySelector('.proto-slug');
      rows[i].setAttribute('data-selected', slugEl && slugEl.textContent === state.selected ? 'true' : 'false');
    }
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    syncUrlState();
    updateSelectedHighlight();
    dialog.textContent = '';

    var recomputed = recomputeRow(row, DATA.model);
    var parityOk = recomputed === row.implied_value_usd;
    var plan = buildFarmPlan(row);
    var chains = row.chains || [];

    dialog.appendChild(el('div', { class: 'drawer-head' },
      el('div', null,
        el('div', { class: 'drawer-eyebrow' },
          el('span', { class: 'brand-sub', text: 'Rank #' + row.rank + ' of ' + DATA.board_size }),
          tierBadge(row.tier)
        ),
        el('h2', { id: 'drawer-title', text: row.name }),
        el('p', { class: 'drawer-sub', text: (row.category || 'Other') + ' · slug: ' + row.slug + (row.listed_at ? ' · tracked since ' + row.listed_at : '') }),
        el('div', { class: 'chain-chips' },
          chains.map(function (c) { return el('span', { class: 'chain-tag', text: c }); })
        )
      ),
      el('button', { type: 'button', class: 'close-btn', text: 'Close', 'aria-label': 'Close protocol detail', onclick: function () { dialog.close(); } })
    ));

    dialog.appendChild(el('section', { class: 'drawer-section' },
      el('h3', { text: 'Value Breakdown (' + DATA.model_version + ')' }),
      el('div', { class: 'arith-table' },
        el('div', { class: 'arith-row' }, el('span', { text: 'Total Value Locked (TVL)' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', { class: 'arith-row' }, el('span', { text: 'Category capture (' + (row.category || 'Default') + ')' }), el('b', { text: 'x ' + row.category_multiple.toFixed(4) })),
        el('div', { class: 'arith-row' }, el('span', { text: 'Multi-chain spread (' + chains.length + ' chain' + (chains.length === 1 ? '' : 's') + ')' }), el('b', { text: 'x ' + row.spread_multiplier.toFixed(4) })),
        el('div', { class: 'arith-row' }, el('span', { text: 'Pre-token persistence (age ' + fmtAge(row.age_days) + ')' }), el('b', { text: 'x ' + row.persist_multiplier.toFixed(4) })),
        el('div', { class: 'arith-row' }, el('span', { text: 'Damped 7d momentum (' + fmtPct(row.change_7d) + ')' }), el('b', { text: 'x ' + row.growth_multiplier.toFixed(4) })),
        el('div', { class: 'arith-row arith-total' }, el('span', { text: 'Implied Value (= TVL x ' + row.effective_multiple.toFixed(4) + ')' }), el('b', { text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'parity-note', text: 'Exact check: ' + usdWhole.format(recomputed) + (parityOk ? ' (matches board.json to the dollar).' : ' (differs from board.json).') + ' Model estimate only.' })
    ));

    dialog.appendChild(el('section', { class: 'drawer-section' },
      el('h3', { text: 'Concrete Farm Plan' }),
      el('div', { class: 'plan-summary' },
        el('div', { class: 'plan-stat' }, el('span', { text: 'Primary chain' }), el('b', { text: plan.chain })),
        el('div', { class: 'plan-stat' }, el('span', { text: 'Suggested capital' }), el('b', { text: '$' + plan.capital + ' ' + plan.asset })),
        el('div', { class: 'plan-stat' }, el('span', { text: 'Hold / est. gas' }), el('b', { text: plan.hold + 'd / ~' + fmtGas(plan.totalGas) }))
      ),
      el('ol', { class: 'step-list' }, plan.steps.map(function (st, idx) {
        return el('li', { class: 'step-card' },
          el('span', { class: 'step-num', text: String(idx + 1) }),
          el('div', { class: 'step-body' },
            el('p', { text: st.text }),
            el('div', { class: 'step-tags' },
              el('span', { class: 'step-tag', text: 'Cost: ' + st.cost }),
              el('span', { class: 'step-tag', text: 'Time: ' + st.time })
            )
          )
        );
      }))
    ));

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function renderBodyOnly() {
    var container = document.getElementById('tab-body');
    var counter = document.getElementById('row-counter');
    if (!container) { render(); return; }
    var list = filteredRows();
    if (counter) counter.textContent = list.length + ' of ' + DATA.board_size + ' pre-token protocols shown';
    container.textContent = '';
    container.appendChild(renderBoardTable(list));
  }

  function render() {
    var activeFocusId = document.activeElement && document.activeElement.id;
    var list = filteredRows();
    root.textContent = '';

    var shell = el('div', { class: 'shell' });
    shell.appendChild(renderHeader());
    shell.appendChild(renderHero());
    shell.appendChild(renderToolbar(list.length));

    var body = el('div', { id: 'tab-body' });
    if (state.tab === 'live') body.appendChild(renderLiveTable());
    else if (state.tab === 'model') body.appendChild(renderModelView());
    else body.appendChild(renderBoardTable(list));
    shell.appendChild(body);

    if (state.tab === 'pre-token') {
      shell.appendChild(renderModelView());
    }

    root.appendChild(shell);
    root.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) root.appendChild(dialog);

    if (activeFocusId) {
      var target = document.getElementById(activeFocusId);
      if (target && typeof target.focus === 'function') {
        target.focus();
        if (target.tagName === 'INPUT') {
          var len = target.value.length;
          target.setSelectionRange(len, len);
        }
      }
    }
    if (state.selected && !dialog.open) openDetail(state.selected);
  }

  readUrlState();
  render();
})();
