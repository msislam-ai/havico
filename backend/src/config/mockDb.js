/**
 * In-memory fallback SQL helper used ONLY by backend/src/config/db.js when
 * DB_HOST is unset or unreachable. Never used when a live MySQL/TiDB pool is active.
 */

const UNIQUE_KEYS = {
  finance_categories: [['user_id', 'type', 'name']],
  budgets: [['user_id', 'category', 'month', 'currency']],
  habit_logs: [['habit_id', 'log_date']],
  daily_reviews: [['user_id', 'review_date']],
  note_folders: [['user_id', 'name']],
  event_occurrence_overrides: [['event_id', 'occurrence_date']],
  schedule_occurrences: [['schedule_id', 'occurrence_date']],
  recovery_attempts: [['challenge_id', 'attempt_number']],
  recovery_milestones: [['challenge_id', 'day_number']],
  exam_syllabus_topics: [['exam_id', 'study_topic_id']],
  notifications: [['user_id', 'ref_key']],
  push_subscriptions: [['token_hash']],
  reminder_jobs: [['source_type', 'source_id', 'occurrence_key']],
  reminder_deliveries: [['reminder_job_id', 'push_subscription_id']],
};

const TABLE_DEFAULTS = {
  finance_categories: {},
  transactions: { savings_goal_id: null, payment_method: null, description: null, notes: null, currency: 'BDT' },
  budgets: { currency: 'BDT' },
  savings_goals: { saved_amount: 0, currency: 'BDT', deadline: null, archived_at: null },
  habits: { description: null, category: null, color: null, icon: null, days_of_week: null, weekly_target: null, archived: 0 },
  habit_logs: { value: 1 },
  goals: {
    description: null, category: null, unit: null, start_value: 0, current_value: 0,
    target_value: 100, progress_mode: 'manual', status: 'active', target_date: null,
    completed_at: null, archived_at: null,
  },
  goal_milestones: { description: null, target_value: null, completed: 0, due_date: null, sort_order: 0, completed_at: null },
  projects: {
    description: null, start_date: null, status: 'planning', status_before_archive: null,
    priority: 'medium', category: null, color: null, deadline: null, archived_at: null,
  },
  project_milestones: { description: null, due_date: null, completed: 0, sort_order: 0, completed_at: null },
  project_activity: {},
  schedules: {
    category: null, date: null, days_of_week: null, start_date: null, end_date: null,
    recurrence_type: 'none', recurrence_interval: 1, recurrence_end_date: null,
    notes: null, reminder_minutes: null, color: null,
  },
  schedule_occurrences: { status: 'completed' },
  events: {
    description: null, category: null, location: null, color: null, all_day: 0,
    start_at: null, end_at: null, start_date: null, end_date: null,
    recurrence_type: 'none', recurrence_interval: 1, recurrence_days: null,
    recurrence_end_date: null, reminder_minutes: null,
  },
  event_occurrence_overrides: { status: 'overridden', override_data: null },
  study_subjects: { description: null, color: null, priority: 'medium', daily_target_min: null, weekly_target_min: null, archived: 0 },
  study_topics: { description: null, priority: 'medium', status: 'not_started', progress_percent: 0, sort_order: 0 },
  study_sessions: { topic_id: null, exam_id: null, status: 'planned', notes: null },
  exams: {
    subject_id: null, exam_type: null, exam_date: null, start_time: null, end_time: null,
    location: null, target_score: null, obtained_score: null, total_marks: null,
    notes: null, color: null, reminder_minutes: null, status: 'upcoming',
  },
  exam_syllabus_topics: { study_topic_id: null, status: 'not_started', sort_order: 0 },
  exam_revision_items: { completed: 0, completed_at: null, sort_order: 0 },
  note_folders: { color: null, sort_order: 0 },
  notes: {
    title: 'Untitled', content: '', category: null, tags: '[]', folder_id: null,
    project_id: null, task_id: null, subject_id: null, goal_id: null, event_id: null,
    pinned: 0, favorite: 0, archived: 0, content_version: 1,
  },
  recovery_challenges: {
    description: null, category: null, motivation: null, target_days: 30,
    status: 'active', attempt: 1,
  },
  recovery_attempts: { status: 'active', ended_on: null },
  recovery_attempt_pauses: { resumed_on: null },
  recovery_logs: { type: 'check_in', note: null },
  recovery_milestones: {},
  recovery_notes: {},
  user_reminders: {
    category: 'general', related_type: null, related_id: null, message: null,
    recurrence: 'none', status: 'active',
  },
  notifications: { body: null, link: null, ref_key: null, due_at: null, read_at: null, source_type: null },
  reminder_jobs: { status: 'pending', attempts: 0, locked_until: null, sent_at: null, last_error: null },
  reminder_deliveries: { status: 'pending', attempts: 0, last_error: null },
  push_subscriptions: {},
  daily_reviews: {
    mood: null, energy: null, productivity_rating: null, wins: null, challenges: null,
    gratitude: null, tomorrow_priorities: null, notes: null,
  },
};

const KNOWN_TABLES = new Set(Object.keys(TABLE_DEFAULTS));

const CASCADE_DELETES = {
  habits: [['habit_logs', 'habit_id']],
  goals: [['goal_milestones', 'goal_id']],
  projects: [['project_milestones', 'project_id'], ['project_activity', 'project_id']],
  events: [['event_occurrence_overrides', 'event_id']],
  schedules: [['schedule_occurrences', 'schedule_id']],
  exams: [['exam_syllabus_topics', 'exam_id'], ['exam_revision_items', 'exam_id']],
  study_subjects: [['study_topics', 'subject_id'], ['study_sessions', 'subject_id']],
  recovery_challenges: [
    ['recovery_attempts', 'challenge_id'],
    ['recovery_logs', 'challenge_id'],
    ['recovery_milestones', 'challenge_id'],
    ['recovery_notes', 'challenge_id'],
  ],
};

function nowSql() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function splitTopLevel(input, delimiter = ',') {
  const parts = [];
  let current = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const prev = input[i - 1];
    if (ch === "'" && !inDouble && prev !== '\\') {
      if (inSingle && input[i + 1] === "'") {
        current += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && prev !== '\\') {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && input.slice(i, i + delimiter.length).toUpperCase() === delimiter.toUpperCase()) {
        parts.push(current.trim());
        current = '';
        i += delimiter.length - 1;
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitLogical(expr, keyword) {
  const parts = [];
  let current = '';
  let depth = 0;
  let inSingle = false;
  const rx = new RegExp(`^\\s+${keyword}\\s+`, 'i');
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'" && expr[i - 1] !== '\\') {
      inSingle = !inSingle;
    } else if (!inSingle) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0) {
        const m = rx.exec(expr.slice(i));
        if (m) {
          parts.push(current.trim());
          current = '';
          i += m[0].length - 1;
          continue;
        }
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function findTopLevelKeyword(sql, keyword) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  const rx = new RegExp(`^${keyword}\\b`, 'i');
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const prev = sql[i - 1];
    if (ch === "'" && !inDouble && prev !== '\\') {
      if (inSingle && sql[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && prev !== '\\') {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0) {
        const beforeOk = i === 0 || !/[a-zA-Z0-9_$]/.test(prev);
        if (beforeOk) {
          const m = rx.exec(sql.slice(i));
          if (m) return { index: i, length: m[0].length };
        }
      }
    }
  }
  return null;
}

function stripOuterParens(str) {
  let s = str.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let inSingle = false;
    let wrapsAll = true;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "'" && s[i - 1] !== '\\') inSingle = !inSingle;
      if (!inSingle) {
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0 && i < s.length - 1) {
            wrapsAll = false;
            break;
          }
        }
      }
    }
    if (!wrapsAll) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function bindPlaceholders(sql, params) {
  const bound = [];
  let idx = 0;
  let out = '';
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') {
      inSingle = !inSingle;
      out += ch;
    } else if (!inSingle && ch === '?') {
      const token = `\x00P${bound.length}\x00`;
      bound.push(params[idx++]);
      out += token;
    } else {
      out += ch;
    }
  }
  return { sql: out, bound };
}

function colKey(expr) {
  const cleaned = expr.trim().replace(/`/g, '');
  const dot = cleaned.lastIndexOf('.');
  return dot >= 0 ? cleaned.slice(dot + 1) : cleaned;
}

function evalScalar(exprRaw, bound, row, insertedValues = null) {
  const expr = stripOuterParens(exprRaw);
  if (!expr) return null;

  const pMatch = expr.match(/^\x00P(\d+)\x00$/);
  if (pMatch) {
    const v = bound[Number(pMatch[1])];
    return v === undefined ? null : v;
  }
  if (/^NULL$/i.test(expr)) return null;
  if (/^TRUE$/i.test(expr)) return 1;
  if (/^FALSE$/i.test(expr)) return 0;
  if (/^(?:UTC_TIMESTAMP|CURRENT_TIMESTAMP|NOW)(?:\(\))?$/i.test(expr)) return nowSql();
  if (/^-?\d+(?:\.\d+)?$/.test(expr)) return Number(expr);
  if (expr.startsWith("'") && expr.endsWith("'")) {
    return expr.slice(1, -1).replace(/''/g, "'");
  }

  const valFn = expr.match(/^VALUES\(\s*`?([a-zA-Z0-9_]+)`?\s*\)$/i);
  if (valFn && insertedValues) {
    return insertedValues[valFn[1]] ?? null;
  }

  const castFn = expr.match(/^CAST\(([\s\S]+?)\s+AS\s+CHAR\)$/i);
  if (castFn) {
    const v = evalScalar(castFn[1], bound, row, insertedValues);
    return v == null ? null : String(v);
  }

  const lowerFn = expr.match(/^LOWER\(([\s\S]+)\)$/i);
  if (lowerFn) {
    const v = evalScalar(lowerFn[1], bound, row, insertedValues);
    return v == null ? null : String(v).toLowerCase();
  }

  const dateFmtFn = expr.match(/^DATE_FORMAT\(([\s\S]+?),\s*'%Y-%m-%d'\)$/i);
  if (dateFmtFn) {
    const v = evalScalar(dateFmtFn[1], bound, row, insertedValues);
    return v == null ? null : String(v).slice(0, 10);
  }

  const timeFmtFn = expr.match(/^TIME_FORMAT\(([\s\S]+?),\s*'%H:%i'\)$/i);
  if (timeFmtFn) {
    const v = evalScalar(timeFmtFn[1], bound, row, insertedValues);
    return v == null ? null : String(v).slice(0, 5);
  }

  if (/^(?:UTC_DATE|CURDATE|CURRENT_DATE)(?:\(\))?$/i.test(expr)) {
    return new Date().toISOString().slice(0, 10);
  }

  if (/^JSON_ARRAY\(\)$/i.test(expr)) return '[]';

  const coalesceFn = expr.match(/^COALESCE\(([\s\S]+)\)$/i);
  if (coalesceFn) {
    for (const arg of splitTopLevel(coalesceFn[1], ',')) {
      const v = evalScalar(arg, bound, row, insertedValues);
      if (v !== null && v !== undefined) return v;
    }
    return null;
  }

  const ifFn = expr.match(/^IF\(([\s\S]+)\)$/i);
  if (ifFn) {
    const args = splitTopLevel(ifFn[1], ',');
    if (args.length === 3) {
      return evalPredicate(args[0], bound, row)
        ? evalScalar(args[1], bound, row, insertedValues)
        : evalScalar(args[2], bound, row, insertedValues);
    }
  }

  const caseFn = expr.match(/^CASE\s+WHEN\s+([\s\S]+?)\s+THEN\s+([\s\S]+?)(?:\s+ELSE\s+([\s\S]+?))?\s+END$/i);
  if (caseFn) {
    if (evalPredicate(caseFn[1], bound, row)) {
      return evalScalar(caseFn[2], bound, row, insertedValues);
    }
    return caseFn[3] ? evalScalar(caseFn[3], bound, row, insertedValues) : null;
  }

  const addSub = expr.match(/^(`?[a-zA-Z_][a-zA-Z0-9_.]*`?)\s*([+-])\s*([\s\S]+)$/);
  if (addSub) {
    const left = Number(evalScalar(addSub[1], bound, row, insertedValues) ?? 0);
    const right = Number(evalScalar(addSub[3], bound, row, insertedValues) ?? 0);
    return addSub[2] === '+' ? left + right : left - right;
  }

  if (row && /^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(expr.replace(/`/g, ''))) {
    const k = colKey(expr);
    if (k in row) return row[k];
  }
  return null;
}

function looseEq(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a === 'boolean' || typeof b === 'boolean') return Number(a) === Number(b);
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  const sa = String(a);
  const sb = String(b);
  if (sa === sb) return true;
  if (sa !== '' && sb !== '' && !Number.isNaN(Number(sa)) && !Number.isNaN(Number(sb))) {
    return Number(sa) === Number(sb);
  }
  return false;
}

function compareValues(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

function likeMatch(value, pattern) {
  if (value == null) return false;
  const escaped = String(pattern)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*')
    .replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, 'is').test(String(value));
}

function evalPredicate(raw, bound, row) {
  const expr = stripOuterParens(raw);
  if (!expr) return true;

  const orParts = splitLogical(expr, 'OR');
  if (orParts.length > 1) return orParts.some((p) => evalPredicate(p, bound, row));

  const andParts = splitLogical(expr, 'AND');
  if (andParts.length > 1) return andParts.every((p) => evalPredicate(p, bound, row));

  if (/^NOT\s+EXISTS\b/i.test(expr) || /^EXISTS\b/i.test(expr)) return true;

  const betweenM = expr.match(/^([\s\S]+?)\s+BETWEEN\s+([\s\S]+?)\s+AND\s+([\s\S]+)$/i);
  if (betweenM) {
    const val = evalScalar(betweenM[1], bound, row);
    const low = evalScalar(betweenM[2], bound, row);
    const high = evalScalar(betweenM[3], bound, row);
    return val != null && low != null && high != null && compareValues(val, low) >= 0 && compareValues(val, high) <= 0;
  }

  const isNull = expr.match(/^([\s\S]+?)\s+IS\s+(NOT\s+)?NULL$/i);
  if (isNull) {
    const val = evalScalar(isNull[1], bound, row);
    return isNull[2] ? val !== null && val !== undefined : val === null || val === undefined;
  }

  const inMatch = expr.match(/^([\s\S]+?)\s+(NOT\s+)?IN\s*\(([\s\S]+)\)$/i);
  if (inMatch) {
    const val = evalScalar(inMatch[1], bound, row);
    const list = splitTopLevel(inMatch[3], ',').map((x) => evalScalar(x, bound, row));
    const found = list.some((item) => looseEq(val, item));
    return inMatch[2] ? !found : found;
  }

  const likeM = expr.match(/^([\s\S]+?)\s+(NOT\s+)?LIKE\s+([\s\S]+)$/i);
  if (likeM) {
    const val = evalScalar(likeM[1], bound, row);
    const pat = evalScalar(likeM[3], bound, row);
    const matched = likeMatch(val, pat);
    return likeM[2] ? !matched : matched;
  }

  const cmp = expr.match(/^([\s\S]+?)\s*(<=|>=|<>|!=|=|<|>)\s*([\s\S]+)$/);
  if (cmp) {
    const left = evalScalar(cmp[1], bound, row);
    const right = evalScalar(cmp[3], bound, row);
    switch (cmp[2]) {
      case '=': return looseEq(left, right);
      case '<>':
      case '!=': return !looseEq(left, right);
      case '<': return left != null && right != null && compareValues(left, right) < 0;
      case '<=': return left != null && right != null && compareValues(left, right) <= 0;
      case '>': return left != null && right != null && compareValues(left, right) > 0;
      case '>=': return left != null && right != null && compareValues(left, right) >= 0;
      default: return false;
    }
  }

  return true;
}

function moneyStr(num) {
  return (Math.round((Number(num) || 0) * 100) / 100).toFixed(2);
}

export function createGenericMockStore(getNextId, sharedTables = {}) {
  const tables = new Map();

  function getTable(name) {
    const key = name.toLowerCase();
    if (!tables.has(key)) tables.set(key, new Map());
    return tables.get(key);
  }

  function findUniqueConflict(tableName, candidate, excludeId = null) {
    const keyDefs = UNIQUE_KEYS[tableName];
    if (!keyDefs) return null;
    const store = getTable(tableName);
    for (const cols of keyDefs) {
      if (cols.some((c) => candidate[c] === null || candidate[c] === undefined)) continue;
      for (const existing of store.values()) {
        if (excludeId !== null && existing.id === excludeId) continue;
        if (cols.every((c) => looseEq(existing[c], candidate[c]))) return existing;
      }
    }
    return null;
  }

  function getExternal(tableName) {
    return sharedTables[tableName] ? [...sharedTables[tableName].values()] : [...getTable(tableName).values()];
  }

  function enrichBudgetRows(userId, month, warningPercent = 80) {
    const budgets = [...getTable('budgets').values()].filter(
      (b) => Number(b.user_id) === Number(userId) && (!month || b.month === month)
    );
    const txns = [...getTable('transactions').values()].filter(
      (t) => Number(t.user_id) === Number(userId) && t.type === 'expense' && t.savings_goal_id == null
    );
    return budgets
      .map((b) => {
        const spent = txns
          .filter(
            (t) =>
              t.currency === b.currency &&
              String(t.txn_date).slice(0, 7) === b.month &&
              (b.category === '*' || t.category === b.category)
          )
          .reduce((sum, t) => sum + Number(t.amount || 0), 0);
        const limit = Number(b.amount || 0);
        const usagePercent = limit > 0 ? Math.round((spent * 1000) / limit) / 10 : 0;
        const warning = spent >= limit && limit > 0
          ? 'overspent'
          : spent * 100 >= limit * Number(warningPercent) && limit > 0
            ? 'approaching'
            : 'on_track';
        return {
          id: b.id,
          category: b.category,
          month: b.month,
          amount: moneyStr(limit),
          currency: String(b.currency),
          spent: moneyStr(spent),
          remaining: moneyStr(limit - spent),
          usage_percent: usagePercent,
          warning,
        };
      })
      .sort((a, b) => a.currency.localeCompare(b.currency) || a.category.localeCompare(b.category));
  }

  function enrichSavingsGoal(goal) {
    const contribs = [...getTable('transactions').values()].filter(
      (t) =>
        Number(t.user_id) === Number(goal.user_id) &&
        Number(t.savings_goal_id) === Number(goal.id) &&
        t.type === 'expense'
    );
    const contribSum = contribs
      .filter((t) => String(t.currency || 'BDT') === String(goal.currency || 'BDT'))
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const saved = Number(goal.saved_amount || 0) + contribSum;
    const target = Number(goal.target_amount || 0);
    const remaining = Math.max(0, target - saved);
    const progress = target > 0 ? Math.min(100, Math.round((saved * 1000) / target) / 10) : 0;
    return {
      ...goal,
      target_amount: moneyStr(target),
      saved_amount: moneyStr(saved),
      remaining_amount: moneyStr(remaining),
      progress_percent: progress,
      contribution_count: contribs.length,
    };
  }

  function enrichRow(tableName, row) {
    if (tableName === 'savings_goals') return enrichSavingsGoal(row);
    if (tableName === 'transactions') {
      return { ...row, amount: moneyStr(row.amount), currency: String(row.currency || 'BDT') };
    }
    if (tableName === 'budgets') {
      return { ...row, amount: moneyStr(row.amount), currency: String(row.currency || 'BDT') };
    }
    if (tableName === 'habit_logs') {
      const habit = getTable('habits').get(Number(row.habit_id));
      return { ...row, archived: habit ? Number(habit.archived || 0) : 1 };
    }
    if (tableName === 'recovery_challenges') {
      const attempt = [...getTable('recovery_attempts').values()].find(
        (a) =>
          Number(a.challenge_id) === Number(row.id) &&
          Number(a.user_id) === Number(row.user_id) &&
          Number(a.attempt_number) === Number(row.attempt)
      );
      return { ...row, current_attempt_id: attempt ? attempt.id : null };
    }
    if (tableName === 'goals') {
      const milestones = [...getTable('goal_milestones').values()].filter(
        (m) => Number(m.goal_id) === Number(row.id) && Number(m.user_id) === Number(row.user_id)
      );
      const completed = milestones.filter((m) => m.completed_at != null).length;
      return {
        ...row,
        total_milestones: milestones.length,
        completed_milestones: completed,
        milestone_total: milestones.length,
        milestone_completed: completed,
      };
    }
    if (tableName === 'goal_milestones') {
      const goal = getTable('goals').get(Number(row.goal_id));
      return { ...row, goal_title: goal?.title || null };
    }
    if (tableName === 'projects') {
      const projectTasks = getExternal('tasks').filter(
        (t) => Number(t.project_id) === Number(row.id) && Number(t.user_id) === Number(row.user_id)
      );
      const completedTasks = projectTasks.filter((t) => t.status === 'completed').length;
      const milestones = [...getTable('project_milestones').values()].filter(
        (m) => Number(m.project_id) === Number(row.id) && Number(m.user_id) === Number(row.user_id)
      );
      return {
        ...row,
        task_count: projectTasks.length,
        completed_tasks: completedTasks,
        progress_percent: projectTasks.length > 0 ? Math.round((completedTasks / projectTasks.length) * 100) : 0,
        task_total: projectTasks.length,
        task_completed: completedTasks,
        milestone_total: milestones.length,
        milestone_completed: milestones.filter((m) => m.completed_at != null || Number(m.completed) === 1).length,
      };
    }
    if (tableName === 'study_subjects') {
      const topics = [...getTable('study_topics').values()].filter(
        (t) => Number(t.subject_id) === Number(row.id) && Number(t.user_id) === Number(row.user_id)
      );
      const avg = topics.length
        ? Math.round(topics.reduce((s, t) => s + Number(t.progress_percent || 0), 0) / topics.length)
        : 0;
      const done = topics.filter((t) => t.status === 'done').length;
      return {
        ...row,
        topic_count: topics.length,
        completed_topics: done,
        completed_topic_count: done,
        average_progress: avg,
      };
    }
    if (tableName === 'study_topics') {
      const subject = getTable('study_subjects').get(Number(row.subject_id));
      return {
        ...row,
        subject_name: subject?.name || null,
        subject_color: subject?.color || null,
        archived: subject ? Number(subject.archived || 0) : 0,
      };
    }
    if (tableName === 'study_sessions') {
      const subject = getTable('study_subjects').get(Number(row.subject_id));
      const topic = row.topic_id != null ? getTable('study_topics').get(Number(row.topic_id)) : null;
      const exam = row.exam_id != null ? getTable('exams').get(Number(row.exam_id)) : null;
      return {
        ...row,
        subject_name: subject?.name || null,
        subject_color: subject?.color || null,
        topic_title: topic?.title || null,
        exam_title: exam?.title || null,
      };
    }
    if (tableName === 'exams') {
      const subject = row.subject_id != null ? getTable('study_subjects').get(Number(row.subject_id)) : null;
      const syl = [...getTable('exam_syllabus_topics').values()].filter(
        (s) => Number(s.exam_id) === Number(row.id) && Number(s.user_id) === Number(row.user_id)
      );
      const rev = [...getTable('exam_revision_items').values()].filter(
        (r) => Number(r.exam_id) === Number(row.id) && Number(r.user_id) === Number(row.user_id)
      );
      return {
        ...row,
        subject_name: subject?.name || null,
        subject_color: subject?.color || null,
        syllabus_total: syl.length,
        syllabus_completed: syl.filter((s) => s.status === 'done' || s.status === 'completed' || s.status === 'revised').length,
        revision_total: rev.length,
        revision_completed: rev.filter((r) => r.checked_at != null || Number(r.completed) === 1).length,
      };
    }
    if (tableName === 'exam_syllabus_topics') {
      const topic = row.study_topic_id != null ? getTable('study_topics').get(Number(row.study_topic_id)) : null;
      return {
        ...row,
        study_topic_title: topic?.title || null,
        study_topic_status: topic?.status || null,
        study_topic_progress: topic?.progress_percent ?? null,
      };
    }
    if (tableName === 'notes') {
      const folder = row.folder_id != null ? getTable('note_folders').get(Number(row.folder_id)) : null;
      const project = row.project_id != null ? getTable('projects').get(Number(row.project_id)) : null;
      const task = row.task_id != null ? getExternal('tasks').find((t) => Number(t.id) === Number(row.task_id)) : null;
      const goal = row.goal_id != null ? getTable('goals').get(Number(row.goal_id)) : null;
      const subject = row.subject_id != null ? getTable('study_subjects').get(Number(row.subject_id)) : null;
      return {
        ...row,
        folder_name: folder?.name || null,
        project_name: project?.name || null,
        task_title: task?.title || null,
        goal_title: goal?.title || null,
        subject_name: subject?.name || null,
      };
    }
    if (tableName === 'note_folders') {
      const count = [...getTable('notes').values()].filter(
        (n) => Number(n.user_id) === Number(row.user_id) && Number(n.folder_id) === Number(row.id) && !Number(n.archived)
      ).length;
      return { ...row, note_count: count };
    }
    return { ...row };
  }

  function handleSpecialQuery(normalized, params) {
    // Finance analytics CTEs
    if (/^WITH\s+monthly\s+AS\b/i.test(normalized)) {
      const [userId, from, to] = params;
      const txns = [...getTable('transactions').values()].filter(
        (t) =>
          Number(t.user_id) === Number(userId) &&
          t.savings_goal_id == null &&
          t.txn_date >= from &&
          t.txn_date <= to
      );
      const byKey = new Map();
      for (const t of txns) {
        const month = String(t.txn_date).slice(0, 7);
        const cur = String(t.currency || 'BDT');
        const key = `${month}|${cur}`;
        if (!byKey.has(key)) byKey.set(key, { month, currency: cur, income: 0, expenses: 0 });
        const acc = byKey.get(key);
        if (t.type === 'income') acc.income += Number(t.amount || 0);
        else acc.expenses += Number(t.amount || 0);
      }
      const maxByCur = new Map();
      for (const v of byKey.values()) {
        maxByCur.set(v.currency, Math.max(maxByCur.get(v.currency) || 0, v.income, v.expenses));
      }
      const rows = [...byKey.values()]
        .map((v) => {
          const max = maxByCur.get(v.currency) || 0;
          return {
            month: v.month,
            currency: v.currency,
            income: moneyStr(v.income),
            expenses: moneyStr(v.expenses),
            income_percent: max > 0 ? Math.round((v.income * 1000) / max) / 10 : 0,
            expense_percent: max > 0 ? Math.round((v.expenses * 1000) / max) / 10 : 0,
          };
        })
        .sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency));
      return [rows, []];
    }

    if (/^WITH\s+category_totals\s+AS\b/i.test(normalized)) {
      const [userId, from, to] = params;
      const txns = [...getTable('transactions').values()].filter(
        (t) =>
          Number(t.user_id) === Number(userId) &&
          t.savings_goal_id == null &&
          t.type === 'expense' &&
          t.txn_date >= from &&
          t.txn_date <= to
      );
      const byKey = new Map();
      const totalByCur = new Map();
      for (const t of txns) {
        const cur = String(t.currency || 'BDT');
        const cat = String(t.category || 'Other');
        const key = `${cur}|${cat}`;
        byKey.set(key, { currency: cur, category: cat, total: (byKey.get(key)?.total || 0) + Number(t.amount || 0) });
        totalByCur.set(cur, (totalByCur.get(cur) || 0) + Number(t.amount || 0));
      }
      const rows = [...byKey.values()]
        .map((v) => {
          const curTotal = totalByCur.get(v.currency) || 0;
          return {
            currency: v.currency,
            category: v.category,
            amount: moneyStr(v.total),
            share_percent: curTotal > 0 ? Math.round((v.total * 1000) / curTotal) / 10 : 0,
          };
        })
        .sort((a, b) => a.currency.localeCompare(b.currency) || Number(b.amount) - Number(a.amount));
      return [rows, []];
    }

    // Finance summary totals grouped by currency
    if (/\bAS\s+net_cash_flow\b/i.test(normalized) && /\bFROM\s+transactions\b/i.test(normalized)) {
      const [userId, start, end] = params;
      const txns = [...getTable('transactions').values()].filter(
        (t) =>
          Number(t.user_id) === Number(userId) &&
          t.savings_goal_id == null &&
          t.txn_date >= start &&
          t.txn_date < end
      );
      const byCur = new Map();
      for (const t of txns) {
        const cur = String(t.currency || 'BDT');
        if (!byCur.has(cur)) byCur.set(cur, { currency: cur, income: 0, expenses: 0 });
        const acc = byCur.get(cur);
        if (t.type === 'income') acc.income += Number(t.amount || 0);
        else acc.expenses += Number(t.amount || 0);
      }
      const rows = [...byCur.values()]
        .map((v) => ({
          currency: v.currency,
          income: moneyStr(v.income),
          expenses: moneyStr(v.expenses),
          net_cash_flow: moneyStr(v.income - v.expenses),
        }))
        .sort((a, b) => a.currency.localeCompare(b.currency));
      return [rows, []];
    }

    // Finance summary budget_remaining grouped by currency
    if (/\bFROM\s*\(\s*SELECT\s+b\.currency,\s*b\.category/i.test(normalized)) {
      const userId = params[2];
      const month = params[3];
      const rows = enrichBudgetRows(userId, month);
      const byCur = new Map();
      for (const b of rows) {
        const hasOverall = rows.some((o) => o.currency === b.currency && o.category === '*');
        if (b.category === '*' || !hasOverall) {
          byCur.set(b.currency, (byCur.get(b.currency) || 0) + Number(b.remaining));
        }
      }
      return [[...byCur.entries()].map(([currency, rem]) => ({ currency, remaining: moneyStr(rem) })), []];
    }

    // Finance budgetRows query
    if (/\bFROM\s+budgets\s+b\b/i.test(normalized) && /\bAS\s+usage_percent\b/i.test(normalized)) {
      const warningPercent = params[0];
      const userId = params[3];
      const month = params[4];
      return [enrichBudgetRows(userId, month, warningPercent), []];
    }

    // Finance category usage EXISTS check
    if (/\bAS\s+transaction_used\b/i.test(normalized) && /\bAS\s+budget_used\b/i.test(normalized)) {
      const [userId, type, name, userId2, name2] = params;
      const txnUsed = [...getTable('transactions').values()].some(
        (t) => Number(t.user_id) === Number(userId) && t.type === type && t.category === name && t.savings_goal_id == null
      );
      const budgetUsed = [...getTable('budgets').values()].some(
        (b) => Number(b.user_id) === Number(userId2) && b.category === name2
      );
      return [[{ transaction_used: txnUsed ? 1 : 0, budget_used: budgetUsed ? 1 : 0 }], []];
    }

    // Notifications unread count
    if (/\bFROM\s+notifications\b/i.test(normalized) && /\bAS\s+(?:unread_count|unread)\b/i.test(normalized)) {
      const userId = params[0];
      const count = [...getTable('notifications').values()].filter(
        (n) => Number(n.user_id) === Number(userId) && n.read_at == null
      ).length;
      return [[{ unread_count: count, unread: count, total: count }], []];
    }

    // Study analytics planned_min grouped by planned_date
    if (/\bAS\s+planned_min\b/i.test(normalized) && /\bFROM\s+study_sessions\b/i.test(normalized) && /\bGROUP\s+BY\s+planned_date\b/i.test(normalized)) {
      const [userId, startDate, endDate] = params;
      const byDate = new Map();
      for (const s of getTable('study_sessions').values()) {
        if (Number(s.user_id) !== Number(userId) || s.status === 'skipped') continue;
        if (s.planned_date < startDate || s.planned_date >= endDate) continue;
        byDate.set(s.planned_date, (byDate.get(s.planned_date) || 0) + Number(s.planned_min || 0));
      }
      return [[...byDate.entries()].map(([planned_date, planned_min]) => ({ planned_date, planned_min })), []];
    }

    // Study analytics subjectRows
    if (/\bFROM\s+study_subjects\s+s\b/i.test(normalized) && /\bAS\s+daily_seconds\b/i.test(normalized)) {
      const [userId, weekStart, weekEnd, , dayStart, dayEnd] = params;
      const focus = getExternal('focus_sessions').filter(
        (f) => Number(f.user_id) === Number(userId) && f.mode === 'focus' && f.status === 'completed'
      );
      const rows = [...getTable('study_subjects').values()]
        .filter((s) => Number(s.user_id) === Number(userId) && !Number(s.archived))
        .map((s) => {
          const enriched = enrichRow('study_subjects', s);
          const actual_seconds = focus
            .filter((f) => Number(f.subject_id) === Number(s.id) && f.started_at >= weekStart && f.started_at < weekEnd)
            .reduce((sum, f) => sum + Number(f.actual_seconds || 0), 0);
          const daily_seconds = focus
            .filter((f) => Number(f.subject_id) === Number(s.id) && f.started_at >= dayStart && f.started_at < dayEnd)
            .reduce((sum, f) => sum + Number(f.actual_seconds || 0), 0);
          return {
            subject_id: s.id,
            name: s.name,
            color: s.color,
            daily_target_min: s.daily_target_min,
            weekly_target_min: s.weekly_target_min,
            actual_seconds,
            daily_seconds,
            topic_count: enriched.topic_count,
            completed_topics: enriched.completed_topics,
            average_progress: enriched.average_progress,
          };
        })
        .sort((a, b) => b.actual_seconds - a.actual_seconds || String(a.name).localeCompare(String(b.name)));
      return [rows, []];
    }

    // Goals widget summary
    if (/\bAS\s+active_count\b/i.test(normalized) && /\bFROM\s+goals\s+g\b/i.test(normalized)) {
      const userId = params[0];
      const active = [...getTable('goals').values()].filter(
        (g) => Number(g.user_id) === Number(userId) && g.status === 'active' && g.archived_at == null
      );
      const progresses = active.map((g) => {
        const enriched = enrichRow('goals', g);
        if (g.progress_method === 'milestones') {
          return enriched.total_milestones > 0
            ? (100 * enriched.completed_milestones) / enriched.total_milestones
            : 0;
        }
        const span = Number(g.target_value || 0) - Number(g.start_value || 0);
        if (span <= 0) return 0;
        return Math.min(100, Math.max(0, (100 * (Number(g.current_value || 0) - Number(g.start_value || 0))) / span));
      });
      const avg = progresses.length ? progresses.reduce((a, b) => a + b, 0) / progresses.length : 0;
      return [[{ active_count: active.length, average_progress: Math.round(avg) }], []];
    }

    return null;
  }

  function handleQuery(normalized, params) {
    const special = handleSpecialQuery(normalized, params);
    if (special) return special;

    // INSERT
    const insMatch = normalized.match(
      /^INSERT\s+(IGNORE\s+)?INTO\s+`?([a-z_][a-z0-9_]*)`?\s*\(([^)]+)\)\s*VALUES\s*([\s\S]*)$/i
    );
    if (insMatch) {
      const isIgnore = Boolean(insMatch[1]);
      const tableName = insMatch[2].toLowerCase();
      if (!KNOWN_TABLES.has(tableName)) return null;

      const cols = splitTopLevel(insMatch[3], ',').map((c) => c.replace(/`/g, '').trim());
      const rest = insMatch[4];
      const dupSplit = rest.split(/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i);
      const valuesPart = dupSplit[0].trim();
      const dupClause = dupSplit[1]?.trim() || null;

      const { bound } = bindPlaceholders(normalized, params);
      const valuesMatch = bindPlaceholders(valuesPart, params.slice(0, (valuesPart.match(/\?/g) || []).length));
      const rowTuples = splitTopLevel(valuesMatch.sql, ',').filter((s) => s.startsWith('('));
      const dupBound = dupClause
        ? bindPlaceholders(dupClause, params.slice((valuesPart.match(/\?/g) || []).length))
        : null;

      const store = getTable(tableName);
      let lastInsertId = 0;
      let affectedRows = 0;

      for (const tuple of rowTuples) {
        const inner = tuple.trim().slice(1, -1);
        const exprs = splitTopLevel(inner, ',');
        const now = nowSql();
        const candidate = { ...TABLE_DEFAULTS[tableName], created_at: now, updated_at: now };
        cols.forEach((col, i) => {
          const val = evalScalar(exprs[i] ?? 'NULL', valuesMatch.bound, candidate);
          candidate[col] = val;
        });

        const conflict = findUniqueConflict(tableName, candidate);
        if (conflict) {
          if (dupClause && dupBound) {
            for (const part of splitTopLevel(dupBound.sql, ',')) {
              const am = part.match(/^\s*`?([a-zA-Z0-9_]+)`?\s*=\s*([\s\S]+)$/);
              if (!am) continue;
              conflict[am[1]] = evalScalar(am[2], dupBound.bound, conflict, candidate);
            }
            conflict.updated_at = now;
            lastInsertId = conflict.id;
            affectedRows += 1;
            continue;
          }
          if (isIgnore) continue;
          const dupErr = new Error(`Duplicate entry for ${tableName}`);
          dupErr.code = 'ER_DUP_ENTRY';
          throw dupErr;
        }

        const id = getNextId();
        candidate.id = id;
        store.set(id, candidate);
        lastInsertId = id;
        affectedRows += 1;
      }

      return [{ insertId: lastInsertId, affectedRows }, []];
    }

    // UPDATE
    const updMatch = normalized.match(
      /^UPDATE\s+`?([a-z_][a-z0-9_]*)`?(?:\s+(?:AS\s+)?(?!SET\b)[a-z_][a-z0-9_]*)?\s+SET\s+([\s\S]+)$/i
    );
    if (updMatch) {
      const tableName = updMatch[1].toLowerCase();
      if (!KNOWN_TABLES.has(tableName)) return null;

      const { sql: boundSql, bound } = bindPlaceholders(updMatch[2], params);
      const whereHit = findTopLevelKeyword(boundSql, 'WHERE');
      const setPart = whereHit ? boundSql.slice(0, whereHit.index).trim() : boundSql.trim();
      const wherePart = whereHit ? boundSql.slice(whereHit.index + whereHit.length).trim() : '';

      const setParts = splitTopLevel(setPart, ',');
      const store = getTable(tableName);
      let affectedRows = 0;

      for (const row of store.values()) {
        if (wherePart && !evalPredicate(wherePart, bound, row)) continue;
        const nextValues = {};
        for (const part of setParts) {
          const am = part.match(/^\s*`?([a-zA-Z0-9_]+)`?\s*=\s*([\s\S]+)$/);
          if (!am) continue;
          nextValues[am[1]] = evalScalar(am[2], bound, row);
        }
        const merged = { ...row, ...nextValues };
        const conflict = findUniqueConflict(tableName, merged, row.id);
        if (conflict) {
          const dupErr = new Error(`Duplicate entry for ${tableName}`);
          dupErr.code = 'ER_DUP_ENTRY';
          throw dupErr;
        }
        Object.assign(row, nextValues, { updated_at: nowSql() });
        if (tableName === 'notes' && 'content' in nextValues) {
          row.content_version = (Number(row.content_version) || 1) + 1;
        }
        affectedRows += 1;
      }

      return [{ affectedRows, insertId: 0 }, []];
    }

    // DELETE
    const delMatch = normalized.match(
      /^DELETE\s+FROM\s+`?([a-z_][a-z0-9_]*)`?(?:\s+(?:AS\s+)?(?!WHERE\b)[a-z_][a-z0-9_]*)?(?:\s+WHERE\s+([\s\S]+))?$/i
    );
    if (delMatch) {
      const tableName = delMatch[1].toLowerCase();
      if (!KNOWN_TABLES.has(tableName)) return null;

      const { sql: whereSql, bound } = bindPlaceholders(delMatch[2] || '', params);
      const store = getTable(tableName);
      let affectedRows = 0;

      for (const [id, row] of [...store.entries()]) {
        if (!whereSql || evalPredicate(whereSql, bound, row)) {
          store.delete(id);
          affectedRows += 1;
          const cascades = CASCADE_DELETES[tableName] || [];
          for (const [childTable, fk] of cascades) {
            const childStore = getTable(childTable);
            for (const [cid, crow] of [...childStore.entries()]) {
              if (Number(crow[fk]) === Number(id)) childStore.delete(cid);
            }
          }
          if (tableName === 'note_folders') {
            for (const note of getTable('notes').values()) {
              if (Number(note.folder_id) === Number(id)) note.folder_id = null;
            }
          }
        }
      }

      return [{ affectedRows, insertId: 0 }, []];
    }

    // SELECT (use paren-aware top-level FROM so correlated subqueries never hijack table detection)
    if (/^SELECT\s+/i.test(normalized)) {
      const fromHit = findTopLevelKeyword(normalized, 'FROM');
      if (fromHit) {
        const selectClause = normalized.slice(6, fromHit.index).trim();
        const afterFrom = normalized.slice(fromHit.index + fromHit.length).trim();
        const fromTableMatch = afterFrom.match(
          /^`?([a-z_][a-z0-9_]*)`?(?:\s+(?:AS\s+)?(?!WHERE\b|ORDER\b|GROUP\b|LIMIT\b|LEFT\b|INNER\b|RIGHT\b|CROSS\b|JOIN\b|SET\b|FOR\b|UNION\b|ON\b|HAVING\b)([a-z_][a-z0-9_]*))?(\s[\s\S]*)?$/i
        );
        if (fromTableMatch) {
          const tableName = fromTableMatch[1].toLowerCase();
          if (!KNOWN_TABLES.has(tableName)) return null;

          const tail = fromTableMatch[3] || '';
          const { sql: boundTail, bound } = bindPlaceholders(tail, params);

          let wherePart = '';
          let orderPart = '';
          let limitVal = null;
          let offsetVal = 0;

          const limitHit = findTopLevelKeyword(boundTail, 'LIMIT');
          let withoutLimit = boundTail;
          if (limitHit) {
            const limitTail = boundTail.slice(limitHit.index + limitHit.length).trim();
            const limitPair = limitTail.match(/^(\x00P\d+\x00|\d+)\s*,\s*(\x00P\d+\x00|\d+)/i);
            const limitSingle = limitPair ? null : limitTail.match(/^(\x00P\d+\x00|\d+)(?:\s+OFFSET\s+(\x00P\d+\x00|\d+))?/i);
            if (limitPair) {
              offsetVal = Number(evalScalar(limitPair[1], bound, {})) || 0;
              limitVal = Number(evalScalar(limitPair[2], bound, {}));
            } else if (limitSingle) {
              limitVal = Number(evalScalar(limitSingle[1], bound, {}));
              if (limitSingle[2]) offsetVal = Number(evalScalar(limitSingle[2], bound, {})) || 0;
            }
            withoutLimit = boundTail.slice(0, limitHit.index);
          }

          const orderHit = findTopLevelKeyword(withoutLimit, 'ORDER\\s+BY');
          const beforeOrder = orderHit ? withoutLimit.slice(0, orderHit.index) : withoutLimit;
          if (orderHit) orderPart = withoutLimit.slice(orderHit.index + orderHit.length).trim();

          const groupHit = findTopLevelKeyword(beforeOrder, 'GROUP\\s+BY');
          const groupIdx = groupHit ? groupHit.index : -1;
          const beforeGroup = groupHit ? beforeOrder.slice(0, groupHit.index) : beforeOrder;

          const whereHit = findTopLevelKeyword(beforeGroup, 'WHERE');
          if (whereHit) {
            wherePart = beforeGroup.slice(whereHit.index + whereHit.length).replace(/\bFOR\s+UPDATE\b/i, '').trim();
          }

          let rows = [...getTable(tableName).values()].map((r) => enrichRow(tableName, r));
          if (wherePart) {
            rows = rows.filter((r) => evalPredicate(wherePart, bound, r));
          }

          // Simple aggregate queries (COUNT / SUM / AVG / MAX / MIN) without GROUP BY
          if (groupIdx < 0 && /\b(?:COUNT|SUM|AVG|MAX|MIN)\s*\(/i.test(selectClause) && !/\*/.test(selectClause.replace(/COUNT\(\*\)/gi, '')) && !/\(\s*SELECT\b/i.test(selectClause)) {
            const exprs = splitTopLevel(selectClause, ',');
            const aggRow = {};
            let allAgg = true;
            for (const expr of exprs) {
              const aliasMatch = expr.match(/\bAS\s+`?([a-zA-Z0-9_]+)`?\s*$/i);
              const alias = aliasMatch ? aliasMatch[1] : expr.trim();
              const body = aliasMatch ? expr.slice(0, aliasMatch.index).trim() : expr.trim();
              if (/^COUNT\(\s*\*\s*\)$/i.test(body) || /^COUNT\(/i.test(body)) {
                aggRow[alias] = rows.length;
              } else if (/^(?:COALESCE\()?\s*SUM\(([^)]+)\)/i.test(body)) {
                const inner = body.match(/SUM\(([^)]+)\)/i)[1].trim();
                if (/[=<>]|IS\s+(?:NOT\s+)?NULL/i.test(inner)) {
                  aggRow[alias] = rows.filter((r) => evalPredicate(inner, bound, r)).length;
                } else {
                  aggRow[alias] = rows.reduce((sum, r) => sum + Number(evalScalar(inner, bound, r) || 0), 0);
                }
              } else if (/^(?:COALESCE\()?\s*(?:ROUND\()?\s*AVG\(([^)]+)\)/i.test(body)) {
                const inner = body.match(/AVG\(([^)]+)\)/i)[1].trim();
                const vals = rows.map((r) => Number(evalScalar(inner, bound, r) || 0));
                const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
                aggRow[alias] = /ROUND\(/i.test(body) ? Math.round(avg) : avg;
              } else if (/^MAX\(([^)]+)\)/i.test(body)) {
                const inner = body.match(/MAX\(([^)]+)\)/i)[1].trim();
                const vals = rows.map((r) => evalScalar(inner, bound, r)).filter((v) => v != null);
                aggRow[alias] = vals.length ? vals.sort().at(-1) : null;
              } else if (/^MIN\(([^)]+)\)/i.test(body)) {
                const inner = body.match(/MIN\(([^)]+)\)/i)[1].trim();
                const vals = rows.map((r) => evalScalar(inner, bound, r)).filter((v) => v != null);
                aggRow[alias] = vals.length ? vals.sort().at(0) : null;
              } else {
                allAgg = false;
                break;
              }
            }
            if (allAgg && Object.keys(aggRow).length) return [[aggRow], []];
          }

          // Support SELECT DISTINCT single_col
          const distMatch = selectClause.match(/^DISTINCT\s+`?([a-zA-Z0-9_.]+)`?$/i);
          if (distMatch) {
            const key = colKey(distMatch[1]);
            const seen = new Set();
            rows = rows.filter((r) => {
              const v = r[key];
              if (seen.has(v)) return false;
              seen.add(v);
              return true;
            });
          }

          if (orderPart) {
            const clauses = splitTopLevel(orderPart, ',');
            rows.sort((a, b) => {
              for (const clause of clauses) {
                const isDesc = /\bDESC\s*$/i.test(clause);
                const expr = clause.replace(/\b(?:ASC|DESC)\s*$/i, '').trim();
                const fieldMatch = expr.match(/^FIELD\(([\s\S]+)\)$/i);
                if (fieldMatch) {
                  const args = splitTopLevel(fieldMatch[1], ',');
                  const col = colKey(args[0]);
                  const order = args.slice(1).map((x) => evalScalar(x, bound, {}));
                  const ia = order.findIndex((v) => looseEq(a[col], v));
                  const ib = order.findIndex((v) => looseEq(b[col], v));
                  const ra = ia >= 0 ? ia : order.length;
                  const rb = ib >= 0 ? ib : order.length;
                  if (ra !== rb) return isDesc ? rb - ra : ra - rb;
                  continue;
                }
                if (/IS\s+NULL/i.test(expr)) {
                  const col = colKey(expr.replace(/\s+IS\s+NULL.*$/i, ''));
                  const diff = Number(a[col] == null) - Number(b[col] == null);
                  if (diff !== 0) return isDesc ? -diff : diff;
                  continue;
                }
                const col = colKey(expr);
                const cmp = compareValues(a[col], b[col]);
                if (cmp !== 0) return isDesc ? -cmp : cmp;
              }
              return 0;
            });
          }

          if (Number.isFinite(limitVal) && limitVal >= 0) {
            rows = rows.slice(offsetVal, offsetVal + limitVal);
          }

          return [rows, []];
        }
      }
    }

    return null;
  }

  function exportSnapshot() {
    const out = {};
    for (const [name, store] of tables.entries()) {
      out[name] = [...store.entries()];
    }
    return out;
  }

  function importSnapshot(data) {
    if (!data || typeof data !== 'object') return;
    for (const [name, entries] of Object.entries(data)) {
      if (!Array.isArray(entries)) continue;
      const store = getTable(name);
      store.clear();
      for (const [id, row] of entries) {
        if (row && typeof row === 'object') {
          store.set(Number(id), row);
        }
      }
    }
  }

  return { handleQuery, getTable, exportSnapshot, importSnapshot };
}
