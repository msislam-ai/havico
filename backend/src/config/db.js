import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env, resolveSslConfig } from './env.js';
import { defaultWidgetRows } from '../services/widgetPresets.js';
import { createGenericMockStore } from './mockDb.js';

const MOCK_DB_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../.havico-local-db.json'
);
const PERSIST_MOCK_DB =
  !process.env.NODE_TEST_CONTEXT &&
  process.env.NODE_ENV !== 'test' &&
  process.env.HAVICO_MOCK_DB_PERSIST !== 'false';

const DEFAULT_NOTIFICATION_CATEGORIES = {
  general: true,
  task: true,
  event: true,
  exam: true,
  goal: true,
  habit: true,
  project: true,
  focus: true,
  study: true,
  recovery: true,
  finance: true,
};

function createMockDb() {
  const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
  let nextId = 2;

  const users = new Map([
    [
      1,
      {
        id: 1,
        firebase_uid: 'local-demo-user',
        email: 'demo@havico.local',
        full_name: 'Demo User',
        photo_url: null,
        timezone: 'UTC',
        theme: 'system',
        primary_category: 'general',
        interests: JSON.stringify([]),
        onboarded: 1,
        created_at: nowSql(),
        updated_at: nowSql(),
      },
    ],
  ]);

  const preferences = new Map([
    [
      1,
      {
        user_id: 1,
        currency: 'USD',
        daily_focus_target_min: 120,
        daily_study_target_min: 60,
        weekly_study_target_min: 420,
        pomodoro_focus_min: 25,
        short_break_min: 5,
        long_break_min: 15,
        long_break_every: 4,
        sound_enabled: 1,
        week_starts_on: 1,
        date_format: 'locale',
        time_format: '12h',
        notification_categories: JSON.stringify(DEFAULT_NOTIFICATION_CATEGORIES),
        push_notifications_enabled: 0,
        quiet_hours_enabled: 0,
        quiet_hours_start: null,
        quiet_hours_end: null,
        created_at: nowSql(),
        updated_at: nowSql(),
      },
    ],
  ]);

  const widgets = new Map([
    [
      1,
      defaultWidgetRows('general').map((w) => ({
        user_id: 1,
        widget_key: w.widget_key,
        position: w.position,
        visible: w.visible,
        size: 'md',
      })),
    ],
  ]);

  const deletedHashes = new Set();
  const focusTimers = new Map();
  const focusSessions = new Map();
  const tasks = new Map();
  const subtasks = new Map();
  const genericStore = createGenericMockStore(() => nextId++, { tasks, focus_sessions: focusSessions, users });

  function restoreMap(target, entries) {
    if (!Array.isArray(entries)) return;
    target.clear();
    for (const [k, v] of entries) target.set(Number(k), v);
  }

  function loadSnapshot() {
    if (!PERSIST_MOCK_DB || !fs.existsSync(MOCK_DB_FILE)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(MOCK_DB_FILE, 'utf8'));
      if (Number.isFinite(raw?.nextId) && raw.nextId > nextId) nextId = raw.nextId;
      restoreMap(users, raw?.users);
      restoreMap(preferences, raw?.preferences);
      restoreMap(widgets, raw?.widgets);
      restoreMap(focusTimers, raw?.focusTimers);
      restoreMap(focusSessions, raw?.focusSessions);
      restoreMap(tasks, raw?.tasks);
      restoreMap(subtasks, raw?.subtasks);
      if (Array.isArray(raw?.deletedHashes)) {
        deletedHashes.clear();
        for (const h of raw.deletedHashes) deletedHashes.add(h);
      }
      genericStore.importSnapshot(raw?.tables);
    } catch (err) {
      console.warn('[AI Studio] Could not restore local fallback database snapshot:', err.message);
    }
  }

  function saveSnapshot() {
    if (!PERSIST_MOCK_DB) return;
    try {
      const payload = {
        nextId,
        users: [...users.entries()],
        preferences: [...preferences.entries()],
        widgets: [...widgets.entries()],
        focusTimers: [...focusTimers.entries()],
        focusSessions: [...focusSessions.entries()],
        tasks: [...tasks.entries()],
        subtasks: [...subtasks.entries()],
        deletedHashes: [...deletedHashes.values()],
        tables: genericStore.exportSnapshot(),
      };
      const tmp = `${MOCK_DB_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, MOCK_DB_FILE);
    } catch (err) {
      console.warn('[AI Studio] Could not save local fallback database snapshot:', err.message);
    }
  }

  loadSnapshot();

  const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

  function subtaskCounts(taskId, userId) {
    let total = 0;
    let done = 0;
    for (const s of subtasks.values()) {
      if (s.task_id === taskId && s.user_id === userId) {
        total += 1;
        if (s.done) done += 1;
      }
    }
    return { subtask_total: total, subtask_done: done };
  }

  function hydrateTask(task) {
    const project = task.project_id != null ? genericStore.getTable('projects').get(Number(task.project_id)) : null;
    return {
      ...task,
      project_name: project?.name || null,
      ...subtaskCounts(task.id, task.user_id),
    };
  }

  function splitTopLevelCommas(input) {
    const parts = [];
    let current = '';
    let depth = 0;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  }

  function parseUtcMs(sqlTimestamp) {
    if (!sqlTimestamp) return Date.now();
    const iso = String(sqlTimestamp).includes('T')
      ? String(sqlTimestamp)
      : `${String(sqlTimestamp).replace(' ', 'T')}Z`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : Date.now();
  }

  function withElapsed(timer) {
    if (!timer) return null;
    const endMs = timer.status === 'paused' && timer.paused_at ? parseUtcMs(timer.paused_at) : Date.now();
    const rawElapsed = Math.floor((endMs - parseUtcMs(timer.started_at)) / 1000) - (Number(timer.paused_seconds) || 0);
    return {
      ...timer,
      elapsed_seconds: Math.max(0, rawElapsed),
    };
  }

  function parseSetAssignments(sql, params) {
    const match = sql.match(/\bSET\s+([\s\S]+?)\s+WHERE\b/i);
    if (!match) return { updates: {}, whereStartIndex: 0 };
    const setClause = match[1];
    const parts = splitTopLevelCommas(setClause);
    const updates = {};
    let idx = 0;
    for (const part of parts) {
      const colMatch = part.match(/^\s*`?([a-zA-Z0-9_]+)`?\s*=\s*([\s\S]+)$/);
      if (!colMatch) continue;
      const col = colMatch[1];
      const expr = colMatch[2].trim();
      const qCount = (expr.match(/\?/g) || []).length;
      if (qCount > 0) {
        const value = params[idx];
        idx += qCount;
        updates[col] = value;
      }
    }
    return { updates, whereStartIndex: idx };
  }

  function extractAggregateRow(sql) {
    // Match SELECT list up to the top-level FROM (skipping subqueries inside parentheses)
    const afterSelect = sql.replace(/^\s*SELECT\s+/i, '');
    let depth = 0;
    let fromIdx = -1;
    let hasTopLevelGroupBy = false;
    for (let i = 0; i < afterSelect.length; i++) {
      const ch = afterSelect[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0) {
        if (fromIdx === -1 && /^FROM\b/i.test(afterSelect.slice(i))) {
          fromIdx = i;
        } else if (fromIdx !== -1 && /^GROUP\s+BY\b/i.test(afterSelect.slice(i))) {
          hasTopLevelGroupBy = true;
          break;
        }
      }
    }
    if (fromIdx === -1 || hasTopLevelGroupBy) return null;
    const selectList = afterSelect.slice(0, fromIdx).trim();
    // Split top-level comma-separated expressions
    const exprs = [];
    let current = '';
    depth = 0;
    for (let i = 0; i < selectList.length; i++) {
      const ch = selectList[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ',' && depth === 0) {
        exprs.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) exprs.push(current.trim());
    if (!exprs.length) return null;

    const row = {};
    for (const expr of exprs) {
      if (!/^(COUNT|SUM|AVG|MAX|MIN|COALESCE|ROUND)\s*\(/i.test(expr)) return null;
      const aliasMatch = expr.match(/\bAS\s+`?([a-zA-Z0-9_]+)`?\s*$/i);
      if (aliasMatch) {
        row[aliasMatch[1]] = 0;
      }
    }
    return Object.keys(row).length ? [row] : null;
  }

  async function execute(sql, params = []) {
    const normalized = String(sql).replace(/\s+/g, ' ').trim();

    if (/^SELECT\s+1\b/i.test(normalized)) {
      return [[{ 1: 1 }], []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+deleted_firebase_uids\b/i.test(normalized)) {
      const key = Buffer.isBuffer(params[0]) ? params[0].toString('hex') : String(params[0]);
      return [deletedHashes.has(key) ? [{ firebase_uid_hash: params[0] }] : [], []];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+deleted_firebase_uids\b/i.test(normalized)) {
      const key = Buffer.isBuffer(params[0]) ? params[0].toString('hex') : String(params[0]);
      deletedHashes.add(key);
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+users\b/i.test(normalized)) {
      if (/\bWHERE\s+firebase_uid\s*=/i.test(normalized)) {
        const uid = params[0];
        const found = [...users.values()].find((u) => u.firebase_uid === uid);
        return [found ? [{ ...found }] : [], []];
      }
      if (/\bWHERE\s+id\s*=/i.test(normalized)) {
        const id = Number(params[0]);
        const found = users.get(id);
        return [found ? [{ ...found }] : [], []];
      }
      return [[...users.values()].map((u) => ({ ...u })), []];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+users\b/i.test(normalized)) {
      const [firebase_uid, email = null, full_name = null, photo_url = null] = params;
      const existing = [...users.values()].find((u) => u.firebase_uid === firebase_uid);
      if (existing) return [{ insertId: 0, affectedRows: 0 }, []];
      const id = nextId++;
      users.set(id, {
        id,
        firebase_uid,
        email,
        full_name,
        photo_url,
        timezone: 'UTC',
        theme: 'system',
        primary_category: 'general',
        interests: JSON.stringify([]),
        onboarded: 0,
        created_at: nowSql(),
        updated_at: nowSql(),
      });
      return [{ insertId: id, affectedRows: 1 }, []];
    }

    if (/^UPDATE\s+`?users`?\b/i.test(normalized)) {
      const { updates, whereStartIndex } = parseSetAssignments(normalized, params);
      const id = Number(params[whereStartIndex]);
      const user = users.get(id);
      if (user) {
        Object.assign(user, updates, { updated_at: nowSql() });
        return [{ affectedRows: 1, insertId: 0 }, []];
      }
      return [{ affectedRows: 0, insertId: 0 }, []];
    }

    if (/^DELETE\s+FROM\s+users\b/i.test(normalized)) {
      const id = Number(params[0]);
      const existed = users.delete(id);
      preferences.delete(id);
      widgets.delete(id);
      return [{ affectedRows: existed ? 1 : 0, insertId: 0 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+user_preferences\b/i.test(normalized)) {
      const userId = Number(params[0]);
      const pref = preferences.get(userId);
      return [pref ? [{ ...pref }] : [], []];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+user_preferences\b/i.test(normalized)) {
      const userId = Number(params[0]);
      if (!preferences.has(userId)) {
        preferences.set(userId, {
          ...preferences.get(1),
          user_id: userId,
          created_at: nowSql(),
          updated_at: nowSql(),
        });
      }
      return [{ insertId: userId, affectedRows: 1 }, []];
    }

    if (/^UPDATE\s+`?user_preferences`?\b/i.test(normalized)) {
      const { updates, whereStartIndex } = parseSetAssignments(normalized, params);
      const userId = Number(params[whereStartIndex]);
      const pref = preferences.get(userId);
      if (pref) {
        Object.assign(pref, updates, { updated_at: nowSql() });
        return [{ affectedRows: 1, insertId: 0 }, []];
      }
      return [{ affectedRows: 0, insertId: 0 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+user_widgets\b/i.test(normalized)) {
      const userId = Number(params[0]);
      const list = [...(widgets.get(userId) || [])].sort(
        (a, b) => a.position - b.position || a.widget_key.localeCompare(b.widget_key)
      );
      return [list.map((w) => ({ ...w })), []];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+user_widgets\b/i.test(normalized)) {
      const [userIdRaw, widget_key, position, visible] = params;
      const userId = Number(userIdRaw);
      if (!widgets.has(userId)) widgets.set(userId, []);
      const list = widgets.get(userId);
      const existing = list.find((w) => w.widget_key === widget_key);
      if (existing) {
        if (/ON DUPLICATE KEY UPDATE/i.test(normalized)) {
          existing.position = Number(position);
          existing.visible = visible ? 1 : 0;
        }
      } else {
        list.push({
          user_id: userId,
          widget_key,
          position: Number(position),
          visible: visible ? 1 : 0,
          size: 'md',
        });
      }
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\binformation_schema\.COLUMNS\b/i.test(normalized)) {
      return [
        params.map((table) => ({
          TABLE_NAME: table,
          COLUMN_NAME: 'user_id',
          DATA_TYPE: 'bigint',
        })),
        [],
      ];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+focus_timer_state\b/i.test(normalized)) {
      const [userIdRaw, mode, title = null, subject_id = null, topic_id = null, study_notes = null, planned_seconds] = params;
      const userId = Number(userIdRaw);
      if (focusTimers.has(userId)) {
        const dup = new Error('Duplicate active focus timer');
        dup.code = 'ER_DUP_ENTRY';
        throw dup;
      }
      const id = nextId++;
      focusTimers.set(userId, {
        id,
        user_id: userId,
        mode,
        title,
        subject_id,
        topic_id,
        study_notes,
        planned_seconds: Number(planned_seconds),
        status: 'running',
        started_at: nowSql(),
        paused_at: null,
        paused_seconds: 0,
      });
      return [{ insertId: id, affectedRows: 1 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+focus_timer_state\b/i.test(normalized)) {
      const userId = Number(params[0]);
      const timer = focusTimers.get(userId);
      return [timer ? [withElapsed(timer)] : [], []];
    }

    if (/^UPDATE\s+focus_timer_state\b/i.test(normalized)) {
      const userId = Number(params[0]);
      const timer = focusTimers.get(userId);
      if (!timer) return [{ affectedRows: 0, insertId: 0 }, []];
      if (/SET\s+status\s*=\s*'paused'/i.test(normalized)) {
        timer.status = 'paused';
        timer.paused_at = nowSql();
      } else if (/SET\s+status\s*=\s*'running'/i.test(normalized)) {
        const pausedMs = timer.paused_at ? Math.max(0, Date.now() - parseUtcMs(timer.paused_at)) : 0;
        timer.paused_seconds = (Number(timer.paused_seconds) || 0) + Math.floor(pausedMs / 1000);
        timer.status = 'running';
        timer.paused_at = null;
      }
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (/^DELETE\s+FROM\s+focus_timer_state\b/i.test(normalized)) {
      const userId = Number(params[0]);
      const existed = focusTimers.delete(userId);
      return [{ affectedRows: existed ? 1 : 0, insertId: 0 }, []];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+focus_sessions\b/i.test(normalized)) {
      const [
        userIdRaw, mode, title = null, planned_seconds, actual_seconds, status, started_at,
        subject_id = null, topic_id = null, study_notes = null,
      ] = params;
      const id = nextId++;
      const now = nowSql();
      focusSessions.set(id, {
        id,
        user_id: Number(userIdRaw),
        mode,
        title,
        planned_seconds: Number(planned_seconds),
        actual_seconds: Number(actual_seconds),
        status,
        started_at: started_at || now,
        ended_at: now,
        created_at: now,
        subject_id,
        topic_id,
        study_notes,
      });
      return [{ insertId: id, affectedRows: 1 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+focus_sessions\b/i.test(normalized)) {
      if (/\bWHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?/i.test(normalized)) {
        const session = focusSessions.get(Number(params[0]));
        const match = session && session.user_id === Number(params[1]);
        return [match ? [{ ...session }] : [], []];
      }
      const userId = Number(params[0]);
      const list = [...focusSessions.values()]
        .filter((s) => s.user_id === userId)
        .sort((a, b) => b.id - a.id);
      if (/\bCOUNT\s*\(/i.test(normalized)) {
        const agg = extractAggregateRow(normalized);
        if (agg) return [agg, []];
      }
      return [list.map((s) => ({ ...s })), []];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+tasks\b/i.test(normalized)) {
      const [
        userIdRaw,
        project_id = null,
        title,
        description = null,
        priority = 'medium',
        status = 'todo',
        due_date = null,
        estimated_min = null,
        category = null,
        rawStatus = status,
      ] = params;
      const id = nextId++;
      const now = nowSql();
      tasks.set(id, {
        id,
        user_id: Number(userIdRaw),
        project_id: project_id == null ? null : Number(project_id),
        title,
        description,
        priority,
        status,
        due_date: due_date || null,
        estimated_min: estimated_min == null ? null : Number(estimated_min),
        category: category || null,
        completed_at: rawStatus === 'completed' ? now : null,
        created_at: now,
        updated_at: now,
      });
      return [{ insertId: id, affectedRows: 1 }, []];
    }

    if (/^UPDATE\s+`?tasks`?\b/i.test(normalized)) {
      const { updates, whereStartIndex } = parseSetAssignments(normalized, params);
      const id = Number(params[whereStartIndex]);
      const userId = Number(params[whereStartIndex + 1]);
      const task = tasks.get(id);
      if (!task || task.user_id !== userId) return [{ affectedRows: 0, insertId: 0 }, []];
      const next = { ...updates };
      if ('completed_at' in next) {
        next.completed_at = next.completed_at === 'completed' ? (task.completed_at || nowSql()) : null;
      }
      if ('project_id' in next && next.project_id != null) {
        next.project_id = Number(next.project_id);
      }
      if ('estimated_min' in next && next.estimated_min != null) {
        next.estimated_min = Number(next.estimated_min);
      }
      Object.assign(task, next, { updated_at: nowSql() });
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (/^DELETE\s+FROM\s+tasks\b/i.test(normalized)) {
      const id = Number(params[0]);
      const userId = Number(params[1]);
      const task = tasks.get(id);
      if (!task || task.user_id !== userId) return [{ affectedRows: 0, insertId: 0 }, []];
      tasks.delete(id);
      for (const [subId, sub] of subtasks.entries()) {
        if (sub.task_id === id && sub.user_id === userId) subtasks.delete(subId);
      }
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+tasks\b/i.test(normalized)) {
      // Single task lookup: loadOwnedTask
      if (/\bWHERE\s+t\.id\s*=\s*\?\s+AND\s+t\.user_id\s*=\s*\?/i.test(normalized)) {
        const task = tasks.get(Number(params[0]));
        const match = task && task.user_id === Number(params[1]);
        return [match ? [hydrateTask(task)] : [], []];
      }

      // Stats aggregate query (/api/tasks/stats)
      if (/\bAS\s+today_total\b/i.test(normalized)) {
        const today = params[0];
        const userId = Number(params[4]);
        const list = [...tasks.values()].filter((t) => t.user_id === userId);
        const row = {
          total: list.length,
          completed: list.filter((t) => t.status === 'completed').length,
          remaining: list.filter((t) => t.status !== 'completed').length,
          today_total: list.filter((t) => t.due_date === today).length,
          today_completed: list.filter((t) => t.due_date === today && t.status === 'completed').length,
          today_remaining: list.filter((t) => t.due_date === today && t.status !== 'completed').length,
          overdue: list.filter((t) => t.due_date && t.due_date < today && t.status !== 'completed').length,
        };
        return [[row], []];
      }

      // Today's tasks (/api/tasks/stats)
      if (/\bWHERE\s+user_id\s*=\s*\?\s+AND\s+due_date\s*=\s*\?/i.test(normalized)) {
        const userId = Number(params[0]);
        const today = params[1];
        const list = [...tasks.values()]
          .filter((t) => t.user_id === userId && t.due_date === today)
          .sort((a, b) => {
            const doneCmp = Number(a.status === 'completed') - Number(b.status === 'completed');
            if (doneCmp !== 0) return doneCmp;
            const priCmp = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
            if (priCmp !== 0) return priCmp;
            return b.created_at.localeCompare(a.created_at);
          })
          .slice(0, 5);
        return [list.map((t) => ({ ...t })), []];
      }

      // Upcoming deadlines (/api/tasks/stats)
      if (/\bWHERE\s+user_id\s*=\s*\?\s+AND\s+due_date\s*>\s*\?\s+AND\s+due_date\s*<=\s*\?/i.test(normalized)) {
        const userId = Number(params[0]);
        const today = params[1];
        const throughDate = params[2];
        const list = [...tasks.values()]
          .filter((t) => t.user_id === userId && t.due_date && t.due_date > today && t.due_date <= throughDate && t.status !== 'completed')
          .sort((a, b) => {
            const dateCmp = a.due_date.localeCompare(b.due_date);
            if (dateCmp !== 0) return dateCmp;
            return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
          })
          .slice(0, 5);
        return [list.map((t) => ({ id: t.id, title: t.title, priority: t.priority, status: t.status, due_date: t.due_date })), []];
      }

      // Main task list query (/api/tasks)
      if (/\bFROM\s+tasks\s+t\b/i.test(normalized)) {
        let pIdx = /\bFROM\s+subtasks\s+WHERE\s+user_id\s*=\s*\?/i.test(normalized) ? 1 : 0;
        const userId = Number(params[pIdx++]);
        let list = [...tasks.values()].filter((t) => t.user_id === userId);
        const wherePart = normalized.match(/\bWHERE\s+([\s\S]+?)(?:\s+ORDER\s+BY\b|$)/i)?.[1] || '';

        if (/t\.title\s+LIKE\s+\?/i.test(wherePart)) {
          const term = String(params[pIdx] || '').replace(/^%|%$/g, '').toLowerCase();
          pIdx += 3;
          list = list.filter((t) =>
            (t.title || '').toLowerCase().includes(term) ||
            (t.description || '').toLowerCase().includes(term) ||
            (t.category || '').toLowerCase().includes(term)
          );
        }
        if (/t\.status\s*=\s*\?/i.test(wherePart)) {
          const st = params[pIdx++];
          list = list.filter((t) => t.status === st);
        }
        if (/t\.priority\s*=\s*\?/i.test(wherePart)) {
          const pr = params[pIdx++];
          list = list.filter((t) => t.priority === pr);
        }
        if (/t\.project_id\s+IS\s+NULL/i.test(wherePart)) {
          list = list.filter((t) => t.project_id == null);
        } else if (/t\.project_id\s*=\s*\?/i.test(wherePart)) {
          const pid = Number(params[pIdx++]);
          list = list.filter((t) => t.project_id === pid);
        }

        const orderPart = normalized.match(/\bORDER\s+BY\s+([\s\S]+)$/i)?.[1] || '';
        list.sort((a, b) => {
          if (/FIELD\(t\.priority/i.test(orderPart)) {
            const priCmp = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
            if (priCmp !== 0) return priCmp;
          }
          if (/t\.due_date\s+DESC/i.test(orderPart)) {
            if (!a.due_date && b.due_date) return 1;
            if (a.due_date && !b.due_date) return -1;
            if (a.due_date && b.due_date) {
              const cmp = b.due_date.localeCompare(a.due_date);
              if (cmp !== 0) return cmp;
            }
          } else if (/t\.due_date\s+ASC/i.test(orderPart)) {
            if (!a.due_date && b.due_date) return 1;
            if (a.due_date && !b.due_date) return -1;
            if (a.due_date && b.due_date) {
              const cmp = a.due_date.localeCompare(b.due_date);
              if (cmp !== 0) return cmp;
            }
          }
          return b.created_at.localeCompare(a.created_at) || b.id - a.id;
        });
        return [list.map(hydrateTask), []];
      }

      if (/\bCOUNT\s*\(/i.test(normalized)) {
        const agg = extractAggregateRow(normalized);
        if (agg) return [agg, []];
      }
      return [[], []];
    }

    if (/^INSERT\b/i.test(normalized) && /\bINTO\s+subtasks\b/i.test(normalized)) {
      const [userIdRaw, taskIdRaw, title] = params;
      const id = nextId++;
      const now = nowSql();
      subtasks.set(id, {
        id,
        user_id: Number(userIdRaw),
        task_id: Number(taskIdRaw),
        title,
        done: 0,
        sort_order: 0,
        created_at: now,
        updated_at: now,
      });
      return [{ insertId: id, affectedRows: 1 }, []];
    }

    if (/^SELECT\b/i.test(normalized) && /\bFROM\s+subtasks\b/i.test(normalized)) {
      if (/\bWHERE\s+id\s*=\s*\?\s+AND\s+task_id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?/i.test(normalized)) {
        const sub = subtasks.get(Number(params[0]));
        const match = sub && sub.task_id === Number(params[1]) && sub.user_id === Number(params[2]);
        return [match ? [{ ...sub }] : [], []];
      }
      if (/\bWHERE\s+task_id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?/i.test(normalized)) {
        const taskId = Number(params[0]);
        const userId = Number(params[1]);
        const list = [...subtasks.values()]
          .filter((s) => s.task_id === taskId && s.user_id === userId)
          .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
        return [list.map((s) => ({ ...s })), []];
      }
      return [[], []];
    }

    if (/^UPDATE\s+`?subtasks`?\b/i.test(normalized)) {
      const { updates, whereStartIndex } = parseSetAssignments(normalized, params);
      const id = Number(params[whereStartIndex]);
      const taskId = Number(params[whereStartIndex + 1]);
      const userId = Number(params[whereStartIndex + 2]);
      const sub = subtasks.get(id);
      if (!sub || sub.task_id !== taskId || sub.user_id !== userId) {
        return [{ affectedRows: 0, insertId: 0 }, []];
      }
      Object.assign(sub, updates, { updated_at: nowSql() });
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (/^DELETE\s+FROM\s+subtasks\b/i.test(normalized)) {
      const id = Number(params[0]);
      const taskId = Number(params[1]);
      const userId = Number(params[2]);
      const sub = subtasks.get(id);
      if (!sub || sub.task_id !== taskId || sub.user_id !== userId) {
        return [{ affectedRows: 0, insertId: 0 }, []];
      }
      subtasks.delete(id);
      return [{ affectedRows: 1, insertId: 0 }, []];
    }

    const genericResult = genericStore.handleQuery(normalized, params);
    if (genericResult !== null) return genericResult;

    if (/^WITH\b/i.test(normalized) || /^\(\s*SELECT\b/i.test(normalized)) {
      return [[], []];
    }

    if (/^SELECT\b/i.test(normalized)) {
      const agg = extractAggregateRow(normalized);
      if (agg) return [agg, []];
      return [[], []];
    }

    return [{ affectedRows: 0, insertId: 0 }, []];
  }

  async function queryImpl(sql, params = []) {
    return execute(sql, params);
  }

  const executeAndPersist = async (sql, params = []) => {
    const result = await execute(sql, params);
    if (/^\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(String(sql))) {
      saveSnapshot();
    }
    return result;
  };

  const connection = {
    execute: executeAndPersist,
    query: executeAndPersist,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };

  return {
    execute: executeAndPersist,
    query: executeAndPersist,
    getConnection: async () => connection,
    end: async () => { saveSnapshot(); },
  };
}

export function toSqlLimit(value, fallback = 25) {
  const num = Math.trunc(Number(value));
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export let isMockDb = !env.dbConfigured;
export let pool;
let lastDbErrorCode = null;

export function getDatabaseStatus() {
  return {
    database: isMockDb ? 'mock' : 'up',
    db_configured: env.dbConfigured,
    db_ssl: Boolean(env.db.ssl),
    ...(lastDbErrorCode ? { db_error_code: lastDbErrorCode } : {}),
  };
}

if (isMockDb) {
  console.warn('[AI Studio] DB_HOST not set — using local fallback database (.havico-local-db.json)');
  pool = createMockDb();
} else {
  const ssl = resolveSslConfig(env.db);
  const mysqlPool = mysql.createPool({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: env.db.database,
    ...(ssl ? { ssl } : {}),
    waitForConnections: true,
    connectionLimit: 10,
    connectTimeout: env.db.connectTimeoutMs,
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: true,
    decimalNumbers: true,
    allowPublicKeyRetrieval: true,
  });

  try {
    await mysqlPool.query('SELECT 1');
    pool = mysqlPool;
    console.log(`[DB] Connected to MySQL/TiDB (${env.db.database}, ssl=${Boolean(ssl)})`);
  } catch (err) {
    lastDbErrorCode = err.code || 'CONNECTION_FAILED';
    console.warn(
      `[AI Studio] MySQL/TiDB unreachable (${lastDbErrorCode}: ${err.message}) — using local fallback database`
    );
    mysqlPool.end().catch(() => {});
    isMockDb = true;
    pool = createMockDb();
  }
}

/** Parameterized query helper. Never interpolate user input into `sql`. */
export async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}
