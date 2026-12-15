// Shared mobile controls for both expense pages.
window.RawahExpenseUI = (() => {
    function node(id) {
        return document.getElementById(id);
    }

    function element(tag, text = '', className = '') {
        const item = document.createElement(tag);
        item.textContent = text;
        if (className) {
            item.className = className;
        }
        return item;
    }

    function today() {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).formatToParts(new Date());
        const part = type => parts.find(item => item.type === type).value;
        return part('year') + '-' + part('month') + '-' + part('day');
    }

    function money(value) {
        // Format decimal text without losing precision in large totals.
        const [whole, fraction = ''] = String(value || '0').split('.');
        const integer = BigInt(whole).toLocaleString('en-IN');
        return '₹' + integer + '.' + fraction.padEnd(2, '0');
    }

    function title(value) {
        const text = String(value || '');
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    function field(label, type, attributes = {}) {
        const wrapper = element('label', label, 'expense-field');
        const input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
        if (type !== 'textarea') {
            input.type = type;
        }
        Object.assign(input, attributes);
        wrapper.append(input);
        return { wrapper, input };
    }

    function options(select, items, selected = '') {
        select.replaceChildren();
        for (const item of items) {
            const option = element('option', item.label);
            option.value = item.value;
            select.append(option);
        }
        select.value = items.some(item => item.value === selected) ?
            selected : (items[0]?.value || '');
    }

    function selection(label, items) {
        const wrapper = element('label', label, 'expense-field');
        const input = document.createElement('select');
        input.required = true;
        options(input, items);
        wrapper.append(input);
        return { wrapper, input };
    }

    function baseFields(form, includeQuantity = false) {
        const date = field('Date', 'date', {
            required: true, value: today(), max: today(), min: '1900-01-01'
        });
        const amount = field('Amount (₹)', 'text', {
            required: true, inputMode: 'decimal', maxLength: 13,
            placeholder: '0.00', pattern: '[0-9]{1,10}(\\.[0-9]{1,2})?'
        });
        const quantity = field('Quantity / unit (optional)', 'text', {
            maxLength: 100, placeholder: 'e.g. 20 kg or 2 packs'
        });
        const remarks = field('Remarks (optional)', 'textarea', {
            rows: 2, maxLength: 500
        });
        form.append(date.wrapper, amount.wrapper);
        if (includeQuantity) {
            form.append(quantity.wrapper);
        }
        form.append(remarks.wrapper);
        return { date, amount, quantity, remarks };
    }

    function button(text, type = 'button', className = 'secondary') {
        const item = element('button', text, className);
        item.type = type;
        return item;
    }

    function status() {
        const item = element('p', '', 'message');
        item.hidden = true;
        item.setAttribute('role', 'status');
        return item;
    }

    function wireSubmit(form, submit, message, save, afterSave) {
        let inFlight = false;
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (inFlight || submit.disabled) {
                return;
            }
            inFlight = true;
            submit.disabled = true;
            form.inert = true;
            Rawah.showMessage(message, '');
            let result;
            try {
                result = await save();
            } catch (error) {
                const text = error.status ? error.message :
                    'Could not confirm save. Check the expense history before retrying. ' + error.message;
                Rawah.showMessage(message, text, true);
                inFlight = false;
                submit.disabled = false;
                form.inert = false;
                return;
            }
            Rawah.showMessage(message, 'Saved successfully.');
            try {
                await afterSave(result);
            } catch (error) {
                Rawah.showMessage(message, 'Saved, but refresh failed. Reload to see the record.', true);
            } finally {
                inFlight = false;
                submit.disabled = false;
                form.inert = false;
            }
        });
    }

    function summary(container, pairs) {
        container.replaceChildren();
        for (const [label, value] of pairs) {
            const row = element('div', '', 'expense-total-row');
            row.append(element('span', label), element('strong', money(value)));
            container.append(row);
        }
    }

    function renderEntries(container, entries, production) {
        container.replaceChildren();
        if (!entries.length) {
            container.append(element('p', 'No expenses for this selection.', 'muted'));
            return;
        }
        for (const entry of entries) {
            const card = element('article', '', 'expense-entry');
            const heading = element('div', '', 'expense-total-row');
            heading.append(element('strong', title(entry.category)),
                element('strong', money(entry.amount)));
            card.append(heading, element('p', entry.expense_date, 'muted'));
            if (production) {
                const product = entry.product_name ?
                    entry.product_name + ' · ' + entry.bottle_ml + ' ml' : 'Shared production expense';
                card.append(element('p', product));
                if (entry.quantity_description) {
                    card.append(element('p', entry.quantity_description, 'muted'));
                }
                if (entry.is_equipment) {
                    card.append(element('p', 'Equipment purchase', 'eyebrow'));
                }
            } else if (entry.employee_name) {
                card.append(element('p', entry.employee_name));
            }
            if (entry.remarks) {
                card.append(element('p', entry.remarks));
            }
            card.append(element('p', 'Recorded by: ' + entry.recorded_by_name, 'muted'));
            container.append(card);
        }
    }

    function history(prefix, endpoint, filter, render) {
        let currentPage = 1;
        let generation = 0;
        const month = node(prefix + '-month');
        const previous = node(prefix + '-previous');
        const next = node(prefix + '-next');
        const message = node(prefix + '-history-message');
        month.value = today().slice(0, 7);
        month.max = month.value;
        async function load(page = 1) {
            const request = ++generation;
            previous.disabled = true;
            next.disabled = true;
            node(prefix + '-totals').replaceChildren();
            node(prefix + '-entries').replaceChildren();
            if (prefix === 'operating-expense') {
                node('expense-salary-totals').replaceChildren();
            }
            Rawah.showMessage(message, 'Loading expenses…');
            try {
                const query = new URLSearchParams({ month: month.value, page: String(page), ...filter() });
                const data = await Rawah.api(endpoint + '?' + query.toString());
                if (request !== generation) {
                    return;
                }
                currentPage = data.page;
                render(data);
                node(prefix + '-page').textContent = 'Page ' + currentPage;
                previous.disabled = currentPage <= 1;
                next.disabled = !data.has_more;
                Rawah.showMessage(message, '');
            } catch (error) {
                if (request === generation) {
                    Rawah.showMessage(message, error.message, true);
                    previous.disabled = currentPage <= 1;
                }
            }
        }
        previous.addEventListener('click', () => load(Math.max(1, currentPage - 1)));
        next.addEventListener('click', () => load(currentPage + 1));
        month.addEventListener('change', () => load());
        node(prefix + '-refresh').addEventListener('click', () => load());
        return {
            load,
            showDate(date) {
                month.value = date.slice(0, 7);
                return load();
            }
        };
    }

    return {
        node, element, today, money, title, field, options, selection,
        baseFields, button, status, wireSubmit, summary, renderEntries, history
    };
})();
