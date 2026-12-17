const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function source(file) {
    return fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
}

test('all shop product rates, including grape, use the same editor', async () => {
    function element() {
        return {
            children: [], listeners: {},
            append(...items) { this.children.push(...items); },
            replaceChildren() { this.children = []; },
            addEventListener(name, callback) { this.listeners[name] = callback; }
        };
    }
    const list = element();
    const message = element();
    const writes = [];
    const sandbox = {
        document: {
            getElementById(id) { return id === 'customer-product-rates' ? list : message; },
            createElement: element
        },
        Rawah: {
            showMessage() {},
            async api(url, options) {
                if (options) {
                    writes.push({ url, body: JSON.parse(options.body) });
                    return { ok: true };
                }
                return { products: [
                    { id: '1', name: 'Grape Juice', bottle_ml: 220, legacy_grape: true, rate: '14.00' },
                    { id: '2', name: 'Watermelon Juice', bottle_ml: 200, rate: '13.00' }
                ] };
            }
        }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(source('public/js/customer_rates_page.js'), sandbox);
    await sandbox.RawahCustomerRates.load('42');
    assert.equal(list.children.length, 2);
    assert.equal(list.children[0].children[0].textContent, 'Grape Juice · 220 ml (₹)');
    assert.equal(list.children[0].children[1].value, '14.00');
    list.children[0].children[1].value = '15.00';
    await list.children[0].listeners.submit({ preventDefault() {} });
    assert.deepEqual(writes[0], { url: '/api/customer-rates/42/1', body: { rate: '15.00' } });
    const html = source('server/views/app.html');
    assert.doesNotMatch(html, /id="(?:edit-)?shop-rate"/);
    assert.doesNotMatch(source('public/js/customers.js'), /Grape rate|form\.elements\.default_rate/);
});

function shareContext(secure, share, canShare) {
    const downloads = [];
    const sandbox = {
        isSecureContext: secure,
        navigator: { share, canShare },
        URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
        document: {
            body: { append() {} },
            createElement() {
                return { click() { downloads.push(this.download); }, remove() {} };
            }
        },
        setTimeout() {},
        Blob,
        TextEncoder
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(source('public/js/bill_share_pdf.js'), sandbox);
    return { api: sandbox.RawahBillShare, downloads };
}

test('bill sharing passes a PDF file to the native share sheet, or downloads on HTTP', async () => {
    const file = { name: 'RW-2026-000042.pdf', type: 'application/pdf' };
    let sent;
    const secure = shareContext(true, async data => { sent = data; }, () => true);
    await secure.api.share(file);
    assert.equal(sent.files[0], file);
    assert.equal(secure.downloads.length, 0);

    const http = shareContext(false);
    await http.api.share(file);
    assert.deepEqual(http.downloads, [file.name]);

    const cancelled = shareContext(true, async () => {
        throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    }, () => true);
    assert.equal(await cancelled.api.share(file), 'Sharing cancelled.');
    assert.equal(cancelled.downloads.length, 0);
});

test('PDF writer produces a cross-reference table with correct byte offsets', async () => {
    const { api } = shareContext(false);
    const image = { width: 1, height: 1, bytes: Uint8Array.from([255, 216, 255, 217]) };
    const blob = api.buildPdf([image, image]);
    assert.equal(blob.type, 'application/pdf');
    const bytes = Buffer.from(await blob.arrayBuffer());
    const text = bytes.toString('latin1');
    assert.match(text, /^%PDF-1\.4/);
    assert.match(text, /\/Count 2/);
    const xref = Number(text.match(/startxref\n(\d+)/)[1]);
    assert.equal(text.slice(xref, xref + 4), 'xref');
    const offsets = text.slice(xref).split('\n').slice(3, 11);
    offsets.forEach((line, i) => {
        const offset = Number(line.slice(0, 10));
        assert.ok(text.slice(offset).startsWith((i + 1) + ' 0 obj'));
    });
});
