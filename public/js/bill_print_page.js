// Standalone printable view. It never posts a financial transaction.
(() => {
    const node = id => document.getElementById(id);
    const format = window.RawahBillingFormat;

    let shareFile = null;

    async function prepareShare(bill) {
        const status = node('bill-share-status');
        status.textContent = 'Preparing shareable PDF...';
        try {
            const pdf = await window.RawahBillShare.generate(bill);
            shareFile = new File([pdf], bill.bill_number + '.pdf', {
                type: 'application/pdf'
            });
            node('bill-share').disabled = false;
            status.textContent = 'Share sends the PDF on supported HTTPS browsers. ' +
                'On local HTTP, it downloads the PDF directly.';
        } catch (error) {
            status.textContent = 'Share PDF unavailable. Use Print / Save as PDF instead.';
        }
    }

    function addLine(label, qty, rate, amount) {
        const row = document.createElement('tr');
        for (const value of [label, qty, format.money(rate), format.money(amount)]) {
            row.append(format.element('td', String(value)));
        }
        node('bill-items').append(row);
    }

    function render(bill) {
        node('bill-number').textContent = bill.bill_number;
        node('bill-date').textContent = format.date(bill.delivery_date);
        node('bill-shop').textContent = bill.shop_name;
        node('bill-address').textContent = bill.address || '';
        node('bill-address').hidden = !bill.address;
        node('bill-agent').textContent = bill.delivered_by;
        node('bill-total-bottles').textContent = bill.total_bottles;
        node('bill-total-amount').textContent = format.money(bill.total_amount);
        node('bill-items').replaceChildren();
        for (const item of bill.items) {
            const row = document.createElement('tr');
            const heading = format.element('th', item.product_name + ' · ' +
                item.bottle_ml + ' ml', 'bill-product-name');
            heading.colSpan = 4;
            row.append(heading);
            node('bill-items').append(row);
            addLine('Bottles sold', item.sold_qty, item.rate, item.sale_amount);
            addLine('Free samples', item.sample_qty, '0', '0');
            addLine('Replacements', item.replacement_qty, '0', '0');
        }
        document.title = bill.bill_number + ' | RAWAH';
        const back = node('bill-back');
        back.href = bill.can_list ? '/billing' : '/delivery';
        back.textContent = bill.can_list ? 'Back to Billing' : 'Back to Line Sales';
        node('bill-document').hidden = false;
        node('bill-message').hidden = true;
        node('bill-print').disabled = false;
        prepareShare(bill);
    }

    async function init() {
        node('bill-print').addEventListener('click', () => window.print());
        node('bill-share').addEventListener('click', async () => {
            if (!shareFile) {
                return;
            }
            const button = node('bill-share');
            button.disabled = true;
            try {
                node('bill-share-status').textContent = await window.RawahBillShare.share(shareFile);
            } catch (error) {
                node('bill-share-status').textContent = 'Sharing failed. Use Print / Save as PDF.';
            } finally {
                button.disabled = false;
            }
        });
        try {
            const id = location.pathname.split('/').filter(Boolean).pop();
            const response = await fetch('/api/billing/' + encodeURIComponent(id));
            if (response.status === 401) {
                location.replace('/login');
                return;
            }
            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.error || 'Unable to load this bill.');
            }
            render(data);
        } catch (error) {
            node('bill-message').textContent = error.message;
            node('bill-message').className = 'message error';
        }
    }

    document.addEventListener('DOMContentLoaded', init);
})();
