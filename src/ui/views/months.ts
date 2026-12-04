/** Un mes: cuadrícula de partidas por cuenta, saldos reales y apuntes. */

import { computeYear, entriesOfMonth, type Line, type LineType, type MonthResult } from '../../calc/engine';
import { historyCellKey, monthKey, todayISO } from '../../calc/keys';
import { parseAmount, sum } from '../../calc/money';
import { setRealBalance } from '../../calc/mutations';
import { accountOrder, columnOrder, inOrder, markKey, moveRow, nextMark, rowKeys, sortedPositions, swapAccounts, withMark } from '../../calc/order';
import { norm } from '../../calc/debts';
import { fmtDate, fmtInput, fmtMoney, fmtNumber, fmtYearMonth, monthName, t, type MessageKey } from '../../i18n';
import { button, card, chip, empty, kpi, money } from '../components';
import type { Ctx } from '../context';
import { h, uid } from '../dom';
import { editDebt, editEntry, editHistoryCell, editOverride, editReserveStart, editStart } from '../forms';
import { icon } from '../icons';
import { signButtons } from '../fields';
import { openImport } from '../import-ai';
import { isFreeRowsAnchor } from '../../calc/extras';
import { historyMonth, prevMonth } from '../../calc/history-carry';
import { monthPdfButton } from '../report-actions';
import { cardTable, freeRows, transferRow } from '../extra-rows';
import { dragHandle, makeSortable } from '../sortable';

/**
 * Modo «Ordenar» de la tabla del mes: se ven las asas (≡) para mover los
 * conceptos. Se queda puesto al cambiar de mes, hasta tocar «Listo».
 */
let ordering = false;

function orderButton(): HTMLButtonElement {
  const btn = button(t(ordering ? 'months.order.done' : 'months.order'), {
    icon: 'sort',
    kind: 'secondary',
    focusKey: 'order-rows',
    onClick: () => {
      ordering = !ordering;
      btn.closest('.card')?.classList.toggle('is-ordering', ordering);
      btn.setAttribute('aria-pressed', String(ordering));
      const label = btn.querySelector('span');
      if (label) label.textContent = t(ordering ? 'months.order.done' : 'months.order');
    },
  });
  btn.setAttribute('aria-pressed', String(ordering));
  return btn;
}

/**
 * Hace que las filas de `table` se puedan arrastrar. `shown` da, para cada
 * grupo, las claves de sus filas en el orden en que se ven.
 */
function sortableRows(ctx: Ctx, table: HTMLElement, shown: Map<string, string[]>): void {
  makeSortable(table, (group, from, to) => {
    const keys = shown.get(group);
    if (!keys) return;
    const { rowOrder: _old, ...rest } = ctx.data.config;
    void _old;
    ctx.commit({ ...ctx.data, config: { ...rest, rowOrder: moveRow(ctx.data.config.rowOrder, keys, from, to) } });
  });
}

/**
 * Nombre de un concepto que se marca a mano tocándolo: verde (ya cobrado o
 * pagado), rojo (aún no) o sin marca. Devuelve el botón y la clase para la celda.
 */
function markedName(ctx: Ctx, ym: string, rowKey: string, name: string): { el: HTMLElement; cls: string } {
  const key = markKey(ym, rowKey);
  const mark = ctx.data.config.marks?.[key];
  const label = mark === 'ok' ? t('mark.ok') : mark === 'no' ? t('mark.no') : t('mark.none');
  const el = h(
    'button',
    {
      type: 'button',
      class: `mark-btn line-name${mark ? ` is-${mark}` : ''}`,
      'aria-label': `${name}: ${label}. ${t('mark.tap')}`,
      title: t('mark.tap'),
      'data-focus-key': `mark-${rowKey}`,
      onclick: () => ctx.commit({ ...ctx.data, config: { ...ctx.data.config, marks: withMark(ctx.data.config.marks, key, nextMark(mark)) } }),
    },
    name,
  );
  return { el, cls: mark ? ` mark-${mark}` : '' };
}

/** Asa para mover la fila `name` (solo se ve en modo «Ordenar»). */
const rowHandle = (name: string, focusKey: string) => dragHandle(t('months.order.move', { name }), focusKey);

/**
 * Cabecera de la columna de una cuenta. En modo «Ordenar» lleva ‹ › para
 * moverla: `prev`/`next` son la cuenta con la que se cambia de sitio (o -1).
 */
function accountHead(ctx: Ctx, name: string, account: number, prev: number, next: number): HTMLElement {
  const move = (other: number, key: MessageKey, glyph: string, dir: string) =>
    h(
      'button',
      {
        type: 'button',
        class: 'col-move-btn',
        'aria-label': t(key, { name }),
        'data-focus-key': `colmove-${account}-${dir}`,
        disabled: other < 0,
        onclick: () => {
          if (account < 0 || other < 0) return;
          const order = accountOrder(ctx.data.config);
          ctx.commit({ ...ctx.data, config: { ...ctx.data.config, accountOrder: swapAccounts(order, account, other) } });
        },
      },
      h('span', { 'aria-hidden': 'true' }, glyph),
    );
  return h(
    'th',
    { scope: 'col', class: 'n' },
    account >= 0 ? h('span', { class: 'col-move' }, move(prev, 'months.order.colPrev', '‹', 'p'), move(next, 'months.order.colNext', '›', 'n')) : null,
    name,
  );
}

/** Meses de años anteriores guardados en `history`, ordenados: `["2026-02", …]`. */
export function historyKeys(ctx: Ctx): string[] {
  return Object.keys(ctx.data.history ?? {}).sort();
}

/** Mes que se abre por defecto: el de hoy si existe (en el año planificado o en el historial); si no, enero. */
export function defaultMonthKey(ctx: Ctx): string {
  const today = todayISO();
  const ym = today.slice(0, 7);
  const { year } = ctx.data.config;
  if (today.startsWith(`${year}-`) || ctx.data.history?.[ym]) return ym;
  return monthKey(year, 1);
}

export function defaultMonth(year: number): number {
  const today = todayISO();
  return today.startsWith(`${year}-`) ? Number(today.slice(5, 7)) : 1;
}

export function monthsView(ctx: Ctx, param: string | undefined): HTMLElement {
  const { config } = ctx.data;
  let ym = defaultMonthKey(ctx);
  if (param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param)) {
    const y = Number(param.slice(0, 4));
    if (y === config.year || ctx.data.history?.[param]) ym = param;
  }
  if (Number(ym.slice(0, 4)) !== config.year) return historyView(ctx, ym);

  const month = Number(ym.slice(5, 7));
  const year = computeYear(ctx.data);
  const result = year.months[month - 1]!;

  return h(
    'div',
    { class: 'view view-months' },
    monthNav(ctx, config.year, month),
    monthPdfButton(ctx, ym),
    h(
      'div',
      { class: 'kpis kpis-4' },
      kpi(t('kpi.income'), result.income),
      kpi(t('kpi.spending'), result.spending),
      kpi(t('kpi.saved'), result.saved),
      kpi(t('kpi.leftover'), result.leftover, { tone: 'accent' }),
    ),
    planCard(ctx, result, month),
    planCardCharges(ctx, result),
    realCard(ctx, result, ym),
    entriesCard(ctx, ym),
  );
}

/** Un mes de un año anterior, tal como estaba en la hoja. Las cifras se pueden cambiar. */
function historyView(ctx: Ctx, ym: string): HTMLElement {
  const m = ctx.data.history![ym]!;
  const { overrides, real_balances } = ctx.data;
  // Cifras con los cambios a mano, saldo que sobró el mes anterior y totales por columna.
  const { prevBalance, edited, extras, debtRows, tot } = historyMonth(ctx.data, ym);
  const prevName = monthName(Number(prevMonth(ym).slice(5, 7)));
  const cell = (value: number | null, ri: number, ci: number, label: string) => {
    const k = historyCellKey(ym, ri, ci);
    const changed = overrides[k] !== undefined;
    return h(
      'td',
      { class: 'n' },
      h(
        'button',
        {
          type: 'button',
          class: `cell-btn${(value ?? 0) < 0 ? ' neg' : ''}${changed ? ' is-changed' : ''}`,
          'aria-label': `${t('action.edit')} ${label}`,
          'data-focus-key': `hcell-${ri}-${ci}`,
          onclick: () => editHistoryCell(ctx, ym, ri, ci, label),
        },
        value === null || Math.abs(value) < 0.005 ? '–' : fmtNumber(value, { sign: true }),
      ),
    );
  };
  // Filas del mes; las libres van delante de la partida elegida en Ajustes (o al final) y el traspaso al final.
  // Columnas en el orden de las cuentas (las que se llaman igual que una cuenta de la app).
  const colAccount = m.cols.map((name) => ctx.data.config.accounts.findIndex((a) => norm(a.name) === norm(name)));
  const cols = columnOrder(colAccount, accountOrder(ctx.data.config));
  const extraOpts = { ym, colNames: m.cols, totalCol: false, noteCol: false, order: cols };
  // Filas en el orden elegido con «Ordenar» (`ri` sigue siendo su posición en la hoja).
  const keys = rowKeys(m.rows.map((r) => r.l));
  const positions = sortedPositions(keys, ctx.data.config.rowOrder);
  const shown = new Map([['h', positions.map((ri) => keys[ri]!)]]);
  const historyBody = () => {
    const out: HTMLElement[] = [];
    let placed = false;
    positions.forEach((ri) => {
      const r = m.rows[ri]!;
      if (!placed && isFreeRowsAnchor(r.l, ctx.data.config.freeRowsBefore)) {
        out.push(...freeRows(ctx, extras, extraOpts));
        placed = true;
      }
      out.push(h('tr', { class: debtRows[ri] ? 'row-line row-debt' : 'row-line', 'data-sort-group': 'h' }, (() => {
        const mk = markedName(ctx, ym, keys[ri]!, r.l);
        return h('th', { scope: 'row', class: mk.cls.trim() || undefined }, rowHandle(r.l, `hmove-${ri}`), mk.el, debtRows[ri] ? h('span', { class: 'debt-note' }, t('months.debt.info')) : null);
      })(), cols.map((ci) => cell(edited[ri]![ci] ?? null, ri, ci, `${r.l} · ${m.cols[ci]}`))));
    });
    if (!placed) out.push(...freeRows(ctx, extras, extraOpts));
    out.push(transferRow(ctx, extras, extraOpts));
    return out;
  };
  const table = h(
    'table',
    { class: 'grid-table plan-table' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('months.col.item')), cols.map((ci, i) => {
      // Se cambia de sitio con la columna de cuenta más cercana a cada lado.
      const near = (step: number) => {
        for (let j = i + step; j >= 0 && j < cols.length; j += step) if (colAccount[cols[j]!]! >= 0) return colAccount[cols[j]!]!;
        return -1;
      };
      return accountHead(ctx, m.cols[ci]!, colAccount[ci]!, near(-1), near(1));
    }))),
    h(
      'tbody',
      null,
      // Lo que sobró a fin del mes anterior (saldo real apuntado): suma a este mes, no es ahorro.
      prevBalance
        ? h(
            'tr',
            { class: 'row-sum row-start' },
            h('th', { scope: 'row' }, t('months.history.prevBalance'), h('span', { class: 'debt-note' }, t('months.history.prevBalance.hint', { month: prevName }))),
            cols.map((ci) => prevBalance[ci] ?? null).map((v) => h('td', { class: `n${(v ?? 0) < 0 ? ' neg' : ''}` }, v === null ? '–' : fmtNumber(v, { sign: true }))),
          )
        : null,
      historyBody(),
      h('tr', { class: 'row-sum row-end' }, h('th', { scope: 'row' }, t('months.row.total')), cols.map((ci) => h('td', { class: 'n strong' }, money(tot[ci] ?? 0, { plain: true })))),
    ),
  );
  sortableRows(ctx, table, shown);
  const fake: MonthResult = {
    month: Number(ym.slice(5, 7)),
    key: ym,
    lines: [],
    start: [],
    startSource: [],
    delta: [],
    end: ctx.data.config.accounts.map(() => 0),
    real: ctx.data.config.accounts.map((_, c) => real_balances[`${ym}_c${c}`] ?? null),
    diff: ctx.data.config.accounts.map(() => null),
    closing: [],
    income: 0,
    spending: 0,
    saved: 0,
    leftover: 0,
    totalClosing: 0,
    debts: [],
    extras,
    reserve: ctx.data.config.accounts.map(() => 0),
  };
  return h(
    'div',
    { class: 'view view-months' },
    monthNav(ctx, Number(ym.slice(0, 4)), Number(ym.slice(5, 7))),
    monthPdfButton(ctx, ym),
    card(
      { title: m.title, sub: t('months.history.sub'), id: 'plan', className: ordering ? 'is-ordering' : '', actions: orderButton() },
      h('p', { class: 'field-hint order-hint' }, t('months.order.hint')),
    h('p', { class: 'field-hint mark-hint' }, t('mark.hint')),
      h('div', { class: 'table-wrap', 'data-scroll-key': 'plan' }, table),
      h('p', { class: 'field-hint' }, t('months.amountsIn')),
    ),
    cardTable(ctx, extras, { ...extraOpts, head: h('tr', null, h('th', { scope: 'col' }, t('months.col.item')), cols.map((ci) => h('th', { scope: 'col', class: 'n' }, m.cols[ci]))) }),
    realCard(ctx, fake, ym, { planned: false }),
    entriesCard(ctx, ym),
  );
}

function monthNav(ctx: Ctx, year: number, month: number): HTMLElement {
  const go = (ym: string) => ctx.go(`#/meses/${ym}`);
  const selectId = uid('month');
  const hist = historyKeys(ctx);
  const inHistory = year !== ctx.data.config.year;
  // Meses disponibles en el año que se está viendo.
  const available = inHistory ? hist.filter((k) => k.startsWith(`${year}-`)).map((k) => Number(k.slice(5, 7))) : Array.from({ length: 12 }, (_, i) => i + 1);
  const pos = available.indexOf(month);
  const prev = pos > 0 ? available[pos - 1]! : null;
  const next = pos >= 0 && pos < available.length - 1 ? available[pos + 1]! : null;
  const years = [...new Set([...hist.map((k) => Number(k.slice(0, 4))), ctx.data.config.year])].sort();
  const yearSwitch =
    years.length > 1
      ? h(
          'div',
          { class: 'segmented year-tabs', role: 'group', 'aria-label': t('months.year') },
          years.map((y) =>
            h(
              'button',
              {
                type: 'button',
                class: 'seg-btn',
                'aria-pressed': String(y === year),
                'data-focus-key': `year-${y}`,
                onclick: () => {
                  if (y === year) return;
                  const prefer = hist.filter((k) => k.startsWith(`${y}-`));
                  const same = monthKey(y, month);
                  go(y === ctx.data.config.year ? same : prefer.includes(same) ? same : (prefer[prefer.length - 1] ?? same));
                },
              },
              String(y),
            ),
          ),
        )
      : null;
  return h(
    'div',
    { class: 'page-head month-nav' },
    h('h1', { class: 'page-title', tabindex: '-1' }, fmtYearMonth(monthKey(year, month))),
    yearSwitch,
    h(
      'div',
      { class: 'month-switch' },
      button(t('months.prev'), { icon: 'prev', iconOnly: true, kind: 'secondary', focusKey: 'month-prev', onClick: () => prev && go(monthKey(year, prev)), className: prev === null ? 'is-hidden' : '' }),
      h('label', { for: selectId, class: 'visually-hidden' }, t('months.pick')),
      h(
        'select',
        { id: selectId, class: 'month-select', 'data-focus-key': 'month-select', onchange: (ev: Event) => go(monthKey(year, Number((ev.target as HTMLSelectElement).value))) },
        available.map((m) => h('option', { value: m, selected: m === month }, monthName(m))),
      ),
      button(t('months.next'), { icon: 'next', iconOnly: true, kind: 'secondary', focusKey: 'month-next', onClick: () => next && go(monthKey(year, next)), className: next === null ? 'is-hidden' : '' }),
    ),
  );
}

const GROUPS: { type: LineType | 'entry'; label: MessageKey }[] = [
  { type: 'Ingreso', label: 'months.group.Ingreso' },
  { type: 'Gasto', label: 'months.group.Gasto' },
  { type: 'Pago', label: 'months.group.Pago' },
  { type: 'Ahorro', label: 'months.group.Ahorro' },
  { type: 'entry', label: 'months.group.entry' },
];

function groupOf(line: Line): LineType | 'entry' {
  if (line.toSpent) return 'Gasto';
  return line.kind === 'entry' ? 'entry' : line.type;
}

function planCard(ctx: Ctx, m: MonthResult, month: number): HTMLElement {
  const accounts = ctx.data.config.accounts;
  // Columnas en el orden elegido en Ajustes; `c` sigue siendo el índice de la cuenta.
  const order = accountOrder(ctx.data.config);
  const several = accounts.length > 1;
  const cols = accounts.length + (several ? 1 : 0);
  const hasNotes = m.lines.some((l) => l.note !== '' && l.kind !== 'entry');
  const span = 1 + cols + (hasNotes ? 1 : 0);
  const noteCell = (text = '') => (hasNotes ? h('td', { class: 'note-cell' }, text) : null);

  const numCell = (value: number, opts: { strong?: boolean; muted?: boolean } = {}) =>
    h('td', { class: `n${opts.strong ? ' strong' : ''}${opts.muted ? ' muted' : ''}` }, money(value, { plain: true }));

  const rows: HTMLElement[] = [];

  // Deuda / Ahorro: aparte del saldo (deuda de la tarjeta, Bausparvertrag…). Lo que hay a fin de mes.
  rows.push(
    h(
      'tr',
      { class: 'row-sum row-reserve' },
      h('th', { scope: 'row' }, t('reserve.row')),
      inOrder(accounts, order).map(({ item: a, index: c }) => {
        const v = m.reserve[c] ?? 0;
        return h(
          'td',
          { class: 'n' },
          h(
            'button',
            {
              type: 'button',
              class: `cell-btn${v < 0 ? ' neg' : ''}${v === 0 ? ' is-empty' : ''}`,
              'data-focus-key': `reserve-${c}`,
              'aria-label': `${t('action.edit')} ${t('reserve.row')} · ${a.name}`,
              onclick: () => editReserveStart(ctx, c),
            },
            v === 0 ? '–' : fmtNumber(v, { sign: true }),
          ),
        );
      }),
      several ? h('td', { class: 'n muted' }, m.reserve.some((v) => v !== 0) ? money(sum(m.reserve), { plain: true, tone: 'none' }) : null) : null,
      noteCell(),
    ),
  );

  // Saldo inicial
  rows.push(
    h(
      'tr',
      { class: 'row-sum row-start' },
      h('th', { scope: 'row' }, t('months.row.start')),
      inOrder(accounts, order).map(({ item: a, index: c }) =>
        h(
          'td',
          { class: 'n' },
          // Tocar el saldo inicial lo cambia: es el saldo real con el que acabó el mes anterior.
          a.spent
            ? null
            : h(
                'button',
                {
                  type: 'button',
                  class: `cell-btn${(m.start[c] ?? 0) < 0 ? ' neg' : ''}${m.startSource[c] === 'real' ? ' is-changed' : ''}`,
                  'data-focus-key': `start-${c}`,
                  'aria-label': `${t('action.edit')} ${t('months.row.start')} · ${a.name}`,
                  onclick: () => editStart(ctx, month, c, m.start[c] ?? 0, m.startSource[c] === 'real'),
                },
                fmtNumber(m.start[c] ?? 0),
              ),
          !a.spent && m.startSource[c] === 'real' ? h('span', { class: 'mark-real', title: t('months.row.start.real', { month: monthName(month === 1 ? 12 : month - 1) }) }, ` · ${t('chip.real')}`) : null,
        ),
      ),
      several ? numCell(sum(m.start)) : null,
      noteCell(),
    ),
  );

  // Deudas que bajan con los pagos del año (p. ej. una tarjeta)
  for (const debt of m.debts) {
    rows.push(
      h(
        'tr',
        { class: 'row-sum row-debt' },
        h('th', { scope: 'row' }, debt.name, h('span', { class: 'debt-note' }, t('months.debt.info'))),
        order.map((c) =>
          c === debt.account
            ? h(
                'td',
                { class: 'n' },
                h(
                  'button',
                  {
                    type: 'button',
                    class: `cell-btn${debt.remaining > 0 ? ' neg' : ''}${debt.manual ? ' is-changed' : ''}`,
                    'data-focus-key': `debt-${debt.index}`,
                    'aria-label': `${t('action.edit')} ${debt.name}`,
                    onclick: () => editDebt(ctx, month, debt.index, debt.name, debt.remaining, debt.manual),
                  },
                  debt.remaining > 0 ? `−${fmtNumber(debt.remaining)}` : '–',
                ),
              )
            : h('td', { class: 'n' }),
        ),
        several ? h('td', { class: 'n' }) : null,
        noteCell(debt.note),
      ),
    );
  }

  const extraOpts = { ym: m.key, colNames: accounts.map((a) => a.name), totalCol: several, noteCol: hasNotes, order };
  let freePlaced = false;
  // Una sola lista, sin bloques: cada concepto se puede mover a cualquier sitio
  // con «Ordenar» (el color ya dice si entra o sale). Solo los pagos que no son
  // mensuales van aparte, en su bloque al final (y se ordenan dentro de él).
  // Sin orden guardado, salen como antes: por bloques propios y luego por tipo.
  // Los apuntes no se mueven.
  const shown = new Map<string, string[]>();
  const sections = ctx.data.config.sections ?? [];
  const rest = m.lines.filter((l) => !sections.includes(l.group));
  const all = [...sections.flatMap((name) => m.lines.filter((l) => l.group === name)), ...GROUPS.flatMap((g) => rest.filter((l) => groupOf(l) === g.type))];
  const listRows = (group: string, lines: Line[]) => {
    const keys = rowKeys(lines.map((l) => (l.kind === 'entry' ? null : l.name)));
    const positions = sortedPositions(keys, ctx.data.config.rowOrder);
    const lineKeys = positions.map((i) => keys[i]!);
    shown.set(group, lineKeys.filter((k): k is string => k !== null));
    positions.forEach((i, li) => {
      const line = lines[i]!;
      if (!freePlaced && line.kind !== 'entry' && isFreeRowsAnchor(line.name, ctx.data.config.freeRowsBefore)) {
        rows.push(...freeRows(ctx, m.extras, extraOpts));
        freePlaced = true;
      }
      const key = lineKeys[li] ?? null;
      rows.push(lineRow(ctx, line, month, order, several, hasNotes, key === null ? undefined : group, key ?? undefined));
    });
  };
  listRows('all', all.filter((l) => l.kind !== 'payment'));
  // Las filas libres van con los conceptos, antes del bloque de pagos.
  if (!freePlaced) {
    rows.push(...freeRows(ctx, m.extras, extraOpts));
    freePlaced = true;
  }
  rows.push(transferRow(ctx, m.extras, extraOpts));
  const payments = all.filter((l) => l.kind === 'payment');
  if (payments.length) {
    rows.push(h('tr', { class: 'row-group' }, h('th', { scope: 'rowgroup', colspan: span }, t('months.group.Pago'))));
    listRows('pay', payments);
  }

  if (m.lines.length === 0) {
    rows.push(h('tr', null, h('td', { colspan: span, class: 'empty-cell' }, t('months.empty'))));
  }

  rows.push(
    h('tr', { class: 'row-sum' }, h('th', { scope: 'row' }, t('months.row.total')), order.map((c) => numCell(m.delta[c] ?? 0)), several ? numCell(sum(m.delta)) : null, noteCell()),
    h(
      'tr',
      { class: 'row-sum row-end' },
      h('th', { scope: 'row' }, t('months.row.end')),
      order.map((c) => (accounts[c]?.spent ? h('td', { class: 'n muted' }, t('months.spent')) : numCell(m.end[c] ?? 0, { strong: true }))),
      several ? numCell(sum(m.end), { strong: true }) : null,
      noteCell(),
    ),
  );

  const table = h(
    'table',
    { class: 'grid-table plan-table' },
    h(
      'thead',
      null,
      h(
        'tr',
        null,
        h('th', { scope: 'col' }, t('months.col.item')),
        order.map((c, i) => accountHead(ctx, accounts[c]?.name ?? '', c, order[i - 1] ?? -1, order[i + 1] ?? -1)),
        several ? h('th', { scope: 'col', class: 'n' }, t('months.col.total')) : null,
        hasNotes ? h('th', { scope: 'col' }, t('months.col.note')) : null,
      ),
    ),
    h('tbody', null, rows),
  );
  sortableRows(ctx, table, shown);

  return card(
    { title: t('months.plan'), sub: t('months.plan.sub'), id: 'plan', className: ordering ? 'is-ordering' : '', actions: orderButton() },
    h('p', { class: 'field-hint order-hint' }, t('months.order.hint')),
    h('p', { class: 'field-hint mark-hint' }, t('mark.hint')),
    h(
      'div',
      { class: 'table-wrap', 'data-scroll-key': 'plan' },
      table,
    ),
    h('p', { class: 'field-hint' }, t('months.amountsIn')),
  );
}

/** Tabla de los cargos de la tarjeta de un mes del año planificado. */
function planCardCharges(ctx: Ctx, m: MonthResult): HTMLElement {
  const accounts = ctx.data.config.accounts;
  const order = accountOrder(ctx.data.config);
  const several = accounts.length > 1;
  const head = h(
    'tr',
    null,
    h('th', { scope: 'col' }, t('months.col.item')),
    order.map((c) => h('th', { scope: 'col', class: 'n' }, accounts[c]?.name ?? '')),
    several ? h('th', { scope: 'col', class: 'n' }, t('months.col.total')) : null,
  );
  return cardTable(ctx, m.extras, { ym: m.key, colNames: accounts.map((a) => a.name), totalCol: several, noteCol: false, order, head });
}

function lineRow(ctx: Ctx, line: Line, month: number, order: number[], several: boolean, hasNotes: boolean, sortGroup?: string, rowKey?: string): HTMLElement {
  const mk = markedName(ctx, monthKey(ctx.data.config.year, month), rowKey ?? `${line.kind}:${line.index}`, line.name);
  const marks = [
    line.estimated ? chip(t('chip.estimated'), 'estimated') : null,
    line.overridden ? chip(t('chip.changed'), 'accent') : null,
  ];
  const label = `${line.name}: ${fmtMoney(line.amount)}`;
  return h(
    'tr',
    { class: `row-line${line.amount === 0 ? ' is-zero' : ''}`, 'data-sort-group': sortGroup },
    h('th', { scope: 'row', class: mk.cls.trim() || undefined }, sortGroup ? rowHandle(line.name, `move-${line.kind}-${line.index}`) : null, mk.el, marks, line.toReserve ? chip(t('reserve.chip'), 'neutral') : null),
    order.map((c) => {
      const delta = line.deltas[c] ?? 0;
      const involved = delta !== 0 || line.account === c || line.to === c;
      if (!involved) return h('td', { class: 'n' });
      // En un traspaso, la cuenta destino suma y la de origen resta.
      const shown = delta !== 0 ? delta : line.to === c ? line.amount : line.type === 'Ingreso' ? line.amount : -line.amount;
      return h(
        'td',
        { class: 'n' },
        h(
          'button',
          {
            type: 'button',
            class: `cell-btn${shown < 0 ? ' neg' : ''}${line.overridden ? ' is-changed' : ''}`,
            'aria-label': `${t('action.edit')} ${label}`,
            'data-focus-key': `cell-${line.kind}-${line.index}-${c}`,
            onclick: () => editOverride(ctx, line, month),
          },
          // Importe 0 (p. ej. la tarjeta, que se escribe a mano cada mes): celda vacía.
          line.amount === 0 ? '–' : fmtNumber(shown, { sign: true }),
        ),
      );
    }),
    several ? h('td', { class: 'n muted' }, line.amount === 0 ? null : money(sum(line.deltas), { plain: true, tone: 'none' })) : null,
    hasNotes ? h('td', { class: 'note-cell' }, line.note) : null,
  );
}

function realCard(ctx: Ctx, m: MonthResult, ym: string, opts: { planned?: boolean } = {}): HTMLElement {
  const planned = opts.planned !== false;
  const accounts = ctx.data.config.accounts;
  const rows = inOrder(accounts, accountOrder(ctx.data.config)).map(({ item: a, index: c }) => {
    const id = uid('real');
    const errId = `${id}-err`;
    const input = h('input', {
      id,
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      class: 'num-input',
      placeholder: t('real.placeholder'),
      enterkeyhint: 'done',
      'aria-describedby': `${id}-planned ${errId}`,
      'data-focus-key': `real-${c}`,
    });
    const real = m.real[c];
    input.value = real === null || real === undefined ? '' : fmtInput(real);
    const error = h('p', { class: 'field-error', id: errId, hidden: true }, t('field.badAmount'));
    const save = () => {
      const text = input.value.trim();
      const value = text === '' ? null : parseAmount(text);
      if (text !== '' && value === null) {
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        return;
      }
      error.hidden = true;
      input.removeAttribute('aria-invalid');
      if (value === (real ?? null)) return;
      ctx.commit(setRealBalance(ctx.data, ym, c, value));
    };
    input.addEventListener('change', save);
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        input.blur();
      }
    });
    const diff = m.diff[c];
    return h(
      'div',
      { class: 'real-row' },
      h('label', { for: id, class: 'real-name' }, a.name),
      planned ? h('p', { class: 'real-planned', id: `${id}-planned` }, h('span', { class: 'muted' }, `${t('real.planned')} `), money(m.end[c] ?? 0)) : h('p', { class: 'real-planned', id: `${id}-planned`, hidden: true }),
      h('div', { class: 'amount-row real-input' }, signButtons(input, () => { if (document.activeElement !== input) save(); }), h('div', { class: 'amount-wrap' }, input, h('span', { class: 'amount-unit', 'aria-hidden': 'true' }, '€'))),
      planned
        ? h(
            'p',
            { class: 'real-diff' },
            h('span', { class: 'muted' }, `${t('real.diff')} `),
            diff === null || diff === undefined ? h('span', { class: 'muted' }, t('real.none')) : money(diff, { sign: true }),
          )
        : null,
      error,
    );
  });
  return card({ title: t('real.title'), sub: t('real.sub'), id: 'real' }, h('div', { class: 'real-list' }, rows));
}

function entriesCard(ctx: Ctx, ym: string): HTMLElement {
  const accounts = ctx.data.config.accounts;
  const list = entriesOfMonth(ctx.data.entries, ym);
  const add = h(
    'div',
    { class: 'button-row card-buttons' },
    button(t('entries.add'), { icon: 'plus', kind: 'primary', focusKey: 'add-entry', onClick: () => editEntry(ctx, ym, null) }),
    button(t('import.short'), { icon: 'upload', focusKey: 'import-entry', onClick: () => openImport(ctx) }),
  );
  return card(
    { title: t('entries.title'), sub: t('entries.sub'), id: 'entries', actions: add },
    list.length === 0
      ? empty(t('entries.empty'))
      : h(
          'ul',
          { class: 'rows' },
          list.map(({ entry }) =>
            h(
              'li',
              null,
              h(
                'button',
                { type: 'button', class: 'row-btn', 'data-focus-key': `entry-${entry.id}`, onclick: () => editEntry(ctx, ym, entry.id) },
                h(
                  'span',
                  { class: 'row-main' },
                  h('span', { class: 'row-title' }, entry.concept),
                  h(
                    'span',
                    { class: 'row-sub' },
                    [entry.date ? fmtDate(entry.date, { weekday: true }) : null, accounts.length > 1 ? (accounts[entry.account]?.name ?? '') : null, entry.note || null]
                      .filter(Boolean)
                      .join(' · '),
                  ),
                ),
                money(entry.type === 'Ingreso' ? entry.amount : -entry.amount, { sign: true }),
                icon('edit', 18),
              ),
            ),
          ),
        ),
  );
}
