const test = require('node:test');
const assert = require('node:assert/strict');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function billedOrder(items, coupon = '') {
  const { subtotal, discount, tax, total } = pricing.computeTotals(items, coupon);
  return { id: 1001, items, coupon, status: 'completed', subtotal, discount, tax, total };
}

const rice = { id: 1, sku: 'RICE', name: 'Rice', hsn: '1006', price: 400, qty: 1 };
const tea = { id: 2, sku: 'TEA', name: 'Tea', hsn: '0902', price: 600, qty: 1 };

test('an undiscounted 18% item matches the billed total and GST', () => {
  const order = billedOrder([tea]);
  const figures = invoice.computeInvoiceFigures(order);
  assert.equal(order.total, 708);
  assert.deepEqual(
    [figures.total, figures.tax, figures.cgst, figures.sgst],
    [708, 108, 54, 54]
  );
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('invoice resolves HSN rates on lines without gstRate', () => {
  const order = billedOrder([rice, tea]);
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual([order.tax, order.total], [128, 1128]);
  assert.deepEqual(
    figures.rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]),
    [[5, 20], [18, 108]]
  );
  assert.deepEqual(
    [figures.tax, figures.cgst, figures.sgst, figures.total],
    [128, 64, 64, 1128]
  );
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('invoice applies the coupon before GST and reconciliation matches', () => {
  const items = [rice, tea];
  const order = billedOrder(items, 'SAVE10');
  const billed = pricing.computeTotals(items, 'SAVE10');
  assert.deepEqual(
    billed.lines.map(({ gstPercent, discount, taxable, tax }) => [gstPercent, discount, taxable, tax]),
    [[5, 40, 360, 18], [18, 60, 540, 97.2]]
  );
  assert.deepEqual([order.discount, order.tax, order.total], [100, 115.2, 1015.2]);

  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual([figures.discount, figures.tax, figures.total], [100, 115.2, 1015.2]);
  const report = reports.getGstReconciliation({ orders: [order] });
  assert.deepEqual([report.totalChecked, report.mismatchCount, report.totalDelta], [1, 0, 0]);
  const [row] = report.rows;
  assert.deepEqual([row.ledgerTax, row.invoiceTax, row.delta, row.matched], [115.2, 115.2, 0, true]);
});

test('invoice respects the percentage coupon cap', () => {
  const order = billedOrder([{ ...tea, price: 2000 }], 'SAVE10');
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual([order.discount, order.tax, order.total], [150, 333, 2183]);
  assert.deepEqual([figures.discount, figures.tax, figures.total], [150, 333, 2183]);
});

test('invoice GST sums the rounded line taxes', () => {
  const order = billedOrder([{ ...tea, price: 0.03 }, { ...tea, id: 3, price: 0.03 }]);
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual([order.tax, order.total], [0.02, 0.08]);
  assert.deepEqual(figures.rows.map(({ lineTax }) => lineTax), [0.01, 0.01]);
  assert.deepEqual([figures.tax, figures.total], [0.02, 0.08]);
});

test('the printable invoice and reconciliation agree with the mixed-rate coupon bill', () => {
  const order = billedOrder([rice, tea], 'SAVE10');
  const figures = invoice.computeInvoiceFigures(order);
  assert.deepEqual(
    [figures.discount, figures.tax, figures.cgst, figures.sgst, figures.total],
    [100, 115.2, 57.6, 57.6, 1015.2]
  );
  assert.deepEqual(
    figures.rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]),
    [[5, 18], [18, 97.2]]
  );
  const html = invoice.render(order);
  assert.match(html, /Invoice Total<\/td><td class="r">₹1015\.20/);
  assert.match(html, /Total GST\)<\/td><td class="r">₹115\.20/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  assert.equal(reports.getGstReconciliation({ orders: [order] }).mismatchCount, 0);
});
