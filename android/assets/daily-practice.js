(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('practice');
  const form = byId('practice-form');
  const source = byId('practice-source');
  const difficulty = byId('practice-difficulty');
  const training = byId('practice-training');
  const markdown = window.markdownit({ html: false, breaks: false });
  markdown.disable(['image', 'link']);
  markdown.inline.ruler.before('escape', 'practice_math', (state, silent) => {
    if (state.src[state.pos] !== '$') return false;
    const opening = state.src.startsWith('$$', state.pos) ? 2 : 1;
    const start = state.pos + opening;
    const end = state.src.indexOf('$'.repeat(opening), start);
    if (end <= start || end >= state.posMax) return false;
    const rawFormula = state.src.slice(start, end);
    if (opening === 1 && /[\r\n]/.test(rawFormula)) return false;
    const formula = rawFormula.trim();
    if (!formula) return false;
    if (!silent) {
      const token = state.push('practice_math', '', 0);
      token.content = formula;
      token.meta = { displayMode: opening === 2 };
    }
    state.pos = end + opening;
    return true;
  });
  markdown.renderer.rules.practice_math = (tokens, index) => {
    const { content, meta } = tokens[index];
    try {
      return window.katex.renderToString(content, {
        output: 'mathml', displayMode: meta.displayMode, trust: false, maxExpand: 100
      });
    } catch {
      return markdown.utils.escapeHtml(content);
    }
  };
  const square = byId('practice-square');
  const category = byId('practice-category');
  const collections = byId('practice-collection');
  const squareStatus = byId('practice-square-status');
  const message = byId('practice-status');
  const drawButton = byId('practice-draw');
  const article = byId('practice-problem');
  const pending = new Map();
  let sequence = 0;
  let saved = {};
  try { saved = JSON.parse(window.Native?.dailyPractice() || '{}') || {}; } catch {}
  const accounts = saved.accounts || {};
  const history = saved.history || {};
  window.practiceHistory = day => history[day] || [];
  function persist() {
    window.Native.saveDailyPractice(JSON.stringify({ ...saved, accounts, history }));
  }
  const accountFields = [
    ['luogu', byId('practice-luogu-account'), /^[0-9]{1,12}$/],
    ['leetcode', byId('practice-leet-account'), /^[A-Za-z0-9_-]{1,40}$/]
  ];
  for (const [platform, input] of accountFields) input.value = accounts[platform] || '';
  const accountStatus = byId('practice-account-status');
  const bindCodeforces = byId('practice-cf-bind');
  const codeforcesStatus = byId('practice-cf-status');
  window.codeforcesLinkChanged = (error = '') => {
    const handle = window.Native?.verifiedCodeforcesHandle?.();
    bindCodeforces.textContent = handle ? '重新绑定 Codeforces' : '绑定 Codeforces';
    codeforcesStatus.textContent = error || (handle ? '已绑定 Codeforces · ' + handle : '');
    codeforcesStatus.hidden = !codeforcesStatus.textContent;
  };
  bindCodeforces.onclick = () => window.Native?.bindCodeforces?.();
  window.codeforcesLinkChanged();
  function showAccounts() {
    accountStatus.replaceChildren();
    for (const [platform] of accountFields) {
      if (!accounts[platform]) continue;
      const link = element('button', '打开' + { luogu: '洛谷', leetcode: '力扣', codeforces: 'Codeforces' }[platform] + '主页');
      link.type = 'button';
      link.onclick = () => window.Native.openPracticePage(platform + '-profile', accounts[platform]);
      accountStatus.append(link);
    }
  }
  showAccounts();
  byId('practice-account-save').onclick = () => {
    const values = accountFields.map(([platform, input, pattern]) => [platform, input.value.trim(), pattern]);
    if (values.some(([, value, pattern]) => value && !pattern.test(value))) {
      accountStatus.textContent = '请检查洛谷 UID 或力扣用户名的格式。';
      return;
    }
    for (const [platform, value] of values) accounts[platform] = value;
    persist();
    showAccounts();
    accountStatus.prepend(document.createTextNode('已保存公开主页。'));
  };

  window.luoguReply = (id, body) => pending.get(id)?.(body);

  function request(path) {
    return new Promise((resolve, reject) => {
      if (!window.Native?.luoguRequest) {
        reject(new Error('请在拾焰 Android 应用内抽题。'));
        return;
      }
      const finish = body => {
        pending.delete(id);
        clearTimeout(timeout);
        try {
          const data = body && JSON.parse(body).data;
          if (!data) throw new Error();
          resolve(data);
        } catch {
          reject(new Error('暂时无法读取洛谷，请检查网络或确认题单公开后重试。'));
        }
      };
      const id = ++sequence;
      const timeout = setTimeout(() => finish(null), 18000);
      pending.set(id, finish);
      try { window.Native.luoguRequest(path, id); } catch { finish(null); }
    });
  }

  function randomIndex(size) { return Math.floor(Math.random() * size); }

  const sources = {
    luogu: {
      name: '洛谷',
      category: '算法竞赛',
      collection: { label: '题单链接或编号（可选）', placeholder: '例如 100' },
      difficulties: ['不限', '入门', '普及-', '普及', '普及+/提高-', '提高', '提高+/省选-', '省选/NOI-', 'NOI/NOI+/CTS'],
      async draw(filters, previous) {
        const { level, collection } = filters;
        let item;
        if (collection) {
          const id = collection.match(/^(?:https:\/\/(?:www\.)?luogu\.com\.cn\/training\/)?([1-9][0-9]{0,9})(?:[/?#].*)?$/)?.[1];
          if (!id) throw new Error('请输入洛谷题单编号或完整的公开题单链接。');
          const data = await request('/training/' + id);
          if (!Array.isArray(data.training?.problems)) throw new Error('无法读取这个题单。');
          const matching = data.training.problems.filter(problem => !level || problem.difficulty === level);
          const alternatives = matching.filter(problem => problem.pid !== previous);
          const pool = alternatives.length ? alternatives : matching;
          item = pool[randomIndex(pool.length)];
        } else {
          const path = '/problem/list?type=luogu' + (level ? '&difficulty=' + level : '') + '&page=';
          const first = (await request(path + '1')).problems;
          if (!first?.count) throw new Error('没有符合条件的题目。');
          if (!Number.isInteger(first.perPage) || first.perPage < 1) throw new Error('洛谷题库格式发生变化。');
          let offset = randomIndex(first.count);
          for (let attempt = 0; attempt < 2; attempt++) {
            const page = Math.floor(offset / first.perPage) + 1;
            const list = page === 1 ? first : (await request(path + page)).problems;
            item = list?.result?.[offset % first.perPage];
            if (item?.pid !== previous || first.count === 1) break;
            offset = (offset + 1 + randomIndex(first.count - 1)) % first.count;
          }
        }
        if (!item || !/^[A-Z][A-Z0-9_]{1,30}$/.test(item.pid)) throw new Error('没有符合条件的题目。');
        const { problem } = await request('/problem/' + item.pid);
        const content = problem?.contenu || problem?.content;
        if (!content?.description || (level && problem.difficulty !== level)) {
          throw new Error('题面暂不可用，请重试。');
        }
        return {
          id: item.pid, title: content.name || problem.name, difficulty: problem.difficulty,
          sections: [
            ['题目背景', content.background], ['题目描述', content.description],
            ['输入格式', content.formatI], ['输出格式', content.formatO], ['说明与提示', content.hint]
          ],
          samples: problem.samples || []
        };
      },
      open: id => window.Native.openLuoguProblem(id)
    }
  };

  const localDay = () => TaskCore.localDay();
  const isToday = () => saved.day === localDay() ||
    (saved.day && saved.day.split('-').map(Number).join('-') === localDay().split('-').map(Number).join('-'));

  function catalog(name, category, rows, open) {
    return {
      name, category, open, difficulties: ['不限', '简单', '中等', '困难'],
      async draw({ level }, previous) {
        const matching = rows.filter(row => !level || level === row[2]);
        const alternatives = matching.filter(row => row[0] !== previous);
        const pool = alternatives.length ? alternatives : matching;
        const [id, title, difficulty, description] = pool[randomIndex(pool.length)];
        return { id, title, difficulty, sections: [['练习目标', description]], samples: [] };
      }
    };
  }
  sources.leetcode = catalog('力扣', '算法', [
    ['two-sum', '两数之和', 1, '练习使用哈希表根据目标值寻找配对下标。'],
    ['valid-parentheses', '有效的括号', 1, '练习用栈匹配括号。'],
    ['binary-search', '二分查找', 1, '练习用区间不变量维护二分查找边界。'],
    ['merge-two-sorted-lists', '合并两个有序链表', 1, '练习逐个连接有序链表节点。'],
    ['longest-substring-without-repeating-characters', '无重复字符的最长子串', 2, '练习使用滑动窗口维护有效区间。'],
    ['number-of-islands', '岛屿数量', 2, '练习在网格中统计连通分量。'],
    ['coin-change', '零钱兑换', 2, '练习求出凑成目标金额所需的最少硬币数。'],
    ['course-schedule', '课程表', 2, '练习用拓扑排序判断是否存在环。'],
    ['trapping-rain-water', '接雨水', 3, '练习根据两侧边界计算积水量。'],
    ['minimum-window-substring', '最小覆盖子串', 3, '练习维护窗口中的字符需求和最短覆盖区间。'],
    ['merge-k-sorted-lists', '合并 K 个升序链表', 3, '练习使用最小堆或分治合并多个有序链表。']
  ], id => window.Native.openPracticePage('leetcode', id));
  let codeforcesCatalog;
  sources.codeforces = {
    name: 'Codeforces',
    category: '算法竞赛',
    difficulties: ['不限', ...Array.from({ length: 28 }, (_, index) => String(800 + index * 100))],
    async draw({ level }, previous) {
      try {
        codeforcesCatalog ||= await request('/api/problemset.problems');
      } catch {
        throw new Error('暂时无法读取 Codeforces 题库，请检查网络后重试。');
      }
      const rating = Number(this.difficulties[level]);
      const matching = codeforcesCatalog.filter(([contest, index, , score]) =>
        (!level || rating === score) && /^[0-9]{1,8}\/[A-Z][A-Z0-9]{0,5}$/.test(contest + '/' + index));
      const alternatives = matching.filter(([contest, index]) => contest + '/' + index !== previous);
      const pool = alternatives.length ? alternatives : matching;
      if (!pool.length) throw new Error('该评分暂无可抽取的题目。');
      const [contest, index, title, score] = pool[randomIndex(pool.length)];
      return { id: contest + '/' + index, title, difficulty: this.difficulties.indexOf(String(score)),
        difficultyLabel: String(score), sections: [], samples: [] };
    },
    open: id => window.Native.openPracticePage('codeforces', id)
  };
  sources.ml = catalog('内置题库', '机器学习', [
    ['normalize', '实现标准化', 1, '输入一个二维数值数组，逐列减去均值并除以总体标准差。常数列输出全零。例：[[1, 7], [3, 7]] → [[-1, 0], [1, 0]]。'],
    ['knn', '手写 k 近邻分类', 2, '输入训练向量、整数标签、查询向量和 k。用欧氏距离选最近邻，距离相同按输入顺序取，票数相同选最小标签。'],
    ['log-loss', '实现数值稳定的逻辑回归损失', 3, '输入二分类标签和未归一化分数，求平均交叉熵及其对分数的梯度。对 ±1000 的分数也应给出有限结果。']
  ]);
  sources.security = catalog('内置题库', '防御安全', [
    ['audit', '统计登录审计日志', 1, '给定合成登录日志，统计每个账号的失败次数，按次数降序输出；相同次数按账号名排序。'],
    ['alert', '合并重复告警', 2, '给定本地合成告警列表，按规则名和设备分组。同组相邻告警间隔不超过 5 分钟时合并，输出起止时间及数量。'],
    ['retention', '校验备份保留规则', 3, '给定合成备份清单及每日、每周保留规则，计算应保留的集合。设计测试覆盖跨周、重复时间戳和缺失日期。']
  ]);

  function setSource() {
    const provider = sources[source.value];
    square.hidden = !provider.collection;
    training.closest('details').hidden = !provider.collection;
    byId('practice-collection-label').textContent = provider.collection?.label || '';
    training.placeholder = provider.collection?.placeholder || '';
    difficulty.replaceChildren(...provider.difficulties.map((label, index) => new Option(label, index)));
  }

  function element(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  }

  function show(entry) {
    article.hidden = !entry;
    article.replaceChildren();
    drawButton.textContent = entry ? '换一题' : '抽取今日题目';
    if (!entry) return;
    const provider = sources[entry.filters.source];
    const { problem } = entry;
    article.append(element('p', [provider.name, problem.id, problem.difficultyLabel || provider.difficulties[problem.difficulty] || '未评级'].join(' · ')));
    article.append(element('h3', problem.title));
    for (const [heading, value] of problem.sections) {
      if (typeof value !== 'string' || !value.trim()) continue;
      const section = element('section', '');
      const body = document.createElement('div');
      body.innerHTML = markdown.render(value);
      body.className = 'practice-prose';
      section.append(element('h4', heading), body);
      article.append(section);
    }
    problem.samples.forEach((sample, index) => {
      const section = element('section', '');
      section.append(element('h4', '样例 ' + (index + 1)), element('h5', '输入'),
        element('pre', sample[0]), element('h5', '输出'), element('pre', sample[1]));
      article.append(section);
    });
    if (provider.open) {
      const open = element('button', '前往' + provider.name + '作答');
      open.type = 'button';
      open.className = 'primary';
      open.onclick = () => provider.open(problem.id);
      article.append(open);
    }
    const records = history[localDay()] || [];
    const completed = records.some(row => row.source === entry.filters.source && row.id === problem.id);
    const mark = element('button', completed ? '撤销完成记录' : '标为完成 · 记入日历');
    mark.type = 'button';
    mark.onclick = () => {
      const day = localDay();
      history[day] = completed
        ? records.filter(row => row.source !== entry.filters.source || row.id !== problem.id)
        : [...records, { source: entry.filters.source, id: problem.id, title: problem.title, provider: provider.name }];
      if (!history[day].length) delete history[day];
      persist();
      window.dispatchEvent(new Event('practice-history-change'));
      show(entry);
    };
    article.append(mark);
  }

  source.replaceChildren(...Object.entries(sources).map(([id, provider]) =>
    new Option(provider.category + ' · ' + provider.name, id)));
  source.value = sources[saved.filters?.source] ? saved.filters.source : 'luogu';
  setSource();
  difficulty.value = saved.filters?.level ?? 0;
  category.value = saved.filters?.category || 'srqc-jc';
  training.value = saved.filters?.category ? '' : saved.filters?.collection ?? '';
  let catalogVersion = 0;
  async function loadCollections(selected = '') {
    const version = ++catalogVersion;
    const type = category.value;
    collections.replaceChildren(new Option('全站随机', ''));
    if (selected) collections.add(new Option('上次选择 · #' + selected, selected, true, true));
    squareStatus.textContent = '正在读取题单…';
    try {
      const first = (await request('/training/list?type=' + type + '&page=1')).trainings;
      if (!Array.isArray(first?.result) || !first.perPage) throw new Error();
      const items = [...first.result];
      for (let page = 2; page <= Math.ceil(first.count / first.perPage); page++) {
        if (version !== catalogVersion) return;
        const next = await request('/training/list?type=' + type + '&page=' + page);
        items.push(...next.trainings.result);
      }
      if (version !== catalogVersion) return;
      collections.replaceChildren(new Option('全站随机', ''), ...items.map(item =>
        new Option(item.name + ' · ' + item.problemCount + ' 题', item.id)));
      collections.value = selected;
      if (collections.selectedIndex < 0) collections.value = '';
      squareStatus.textContent = items.length ? '' : '当前分类暂无题单。';
    } catch {
      if (version === catalogVersion) squareStatus.textContent = '读取失败，重新展开题单广场可重试。';
    }
  }
  square.ontoggle = () => {
    if (square.open) loadCollections(collections.value);
  };
  if (saved.filters?.category && saved.filters.collection) {
    const id = saved.filters.collection;
    collections.add(new Option('上次选择 · #' + id, id, true, true));
    square.open = true;
  }
  category.onchange = () => loadCollections();
  collections.onchange = () => { training.value = ''; };
  training.oninput = () => { collections.value = ''; };
  source.onchange = () => { training.value = ''; setSource(); };

  byId('practice-open').onclick = () => {
    if (!drawButton.disabled) {
      message.textContent = '';
      show(isToday() && sources[saved.filters?.source] ? saved : null);
    }
    dialog.showModal();
  };

  form.onsubmit = async event => {
    event.preventDefault();
    const filters = {
      source: source.value, level: Number(difficulty.value),
      collection: source.value === 'luogu' ? training.value.trim() || collections.value : '',
      category: source.value === 'luogu' && collections.value ? category.value : ''
    };
    for (const field of form.elements) field.disabled = true;
    message.textContent = '正在抽题…';
    try {
      const previous = isToday() && saved.filters?.source === filters.source ? saved.problem.id : '';
      const problem = await sources[filters.source].draw(filters, previous);
      saved = { day: localDay(), filters, problem };
      persist();
      show(saved);
      if (dialog.open && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
        article.animate([{ opacity: 0.45 }, { opacity: 1 }], {
          duration: 180, easing: 'cubic-bezier(.23,1,.32,1)'
        });
      }
      message.textContent = previous === problem.id ? '当前条件只有这道题可选。' : '今日题目已更新。';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      for (const field of form.elements) field.disabled = false;
    }
  };
})();
