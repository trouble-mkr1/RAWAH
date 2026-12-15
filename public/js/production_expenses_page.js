window.RawahProductionExpenses = (() => {
    const endpoint = '/api/production-expenses';
    const ui = window.RawahExpenseUI;
    const shared = [
        { value: 'electricity', label: 'Electricity' },
        { value: 'water', label: 'Water' },
        { value: 'gas', label: 'Gas' },
        { value: 'extra', label: 'Extra (shared equipment / other)' }
    ];
    let history;

    function isSharedUtility(material) {
        return ['electricity', 'water', 'gas'].includes(material.name.toLowerCase());
    }

    function expenseForm(product = null) {
        const details = ui.element('details', '', 'expense-form-details');
        details.append(ui.element('summary', '+ Record expense', 'catalog-summary'));
        const form = document.createElement('form');
        const items = product ? product.materials.filter(material =>
            material.is_active && !isSharedUtility(material)).map(material => ({
            value: String(material.id), label: material.name, extra: material.is_extra
        })) : shared;
        const category = ui.selection('Material / expense category', items);
        form.append(category.wrapper);
        const fields = ui.baseFields(form, true);
        const equipmentLabel = ui.element('label', '', 'check');
        const equipment = document.createElement('input');
        equipment.type = 'checkbox';
        equipmentLabel.append(equipment, document.createTextNode('Equipment / machinery purchase'));
        form.append(equipmentLabel);
        const submit = ui.button('Save expense', 'submit', 'primary');
        const message = ui.status();
        form.append(submit, message);
        details.append(form);

        function updateCategory() {
            const item = items.find(item => item.value === category.input.value);
            const extra = Boolean(item && (product ? item.extra : item.value === 'extra'));
            equipmentLabel.hidden = !extra;
            fields.remarks.input.required = extra;
            fields.remarks.input.placeholder = extra ? 'Describe the Extra purchase (required)' : '';
            if (!extra) {
                equipment.checked = false;
            }
        }
        category.input.addEventListener('change', updateCategory);
        updateCategory();
        if (!items.length) {
            submit.disabled = true;
        }
        ui.wireSubmit(form, submit, message, () => {
            const body = {
                scope: product ? 'product' : 'shared',
                expense_date: fields.date.input.value,
                amount: fields.amount.input.value,
                quantity_description: fields.quantity.input.value,
                remarks: fields.remarks.input.value,
                is_equipment: Boolean(equipment.checked)
            };
            if (product) {
                body.product_id = String(product.id);
                body.material_id = category.input.value;
            } else {
                body.category = category.input.value;
            }
            return Rawah.api(endpoint, { method: 'POST', body: JSON.stringify(body) });
        }, async () => {
            const date = fields.date.input.value;
            fields.amount.input.value = '';
            fields.quantity.input.value = '';
            fields.remarks.input.value = '';
            equipment.checked = false;
            ui.node('production-expense-filter').value = product ? String(product.id) : 'shared';
            await history.showDate(date);
        });
        return details;
    }

    function syncProducts(products) {
        const select = ui.node('production-expense-filter');
        const current = select.value;
        ui.options(select, [
            { value: 'all', label: 'All production expenses' },
            { value: 'shared', label: 'Shared expenses only' },
            ...products.map(product => ({
                value: String(product.id),
                label: product.name + ' · ' + product.bottle_ml + ' ml'
            }))
        ], current);
    }

    async function init() {
        ui.node('shared-expense-form').append(expenseForm());
        const select = ui.node('production-expense-filter');
        history = ui.history('production-expense', endpoint, () => {
            const value = select.value;
            return ['all', 'shared'].includes(value) ? { scope: value } :
                { scope: 'product', product_id: value };
        }, data => {
            ui.summary(ui.node('production-expense-totals'), [
                ['Total recorded expenses', data.totals.total],
                ['Ordinary production expenses', data.totals.ordinary],
                ['Equipment purchases', data.totals.equipment]
            ]);
            ui.renderEntries(ui.node('production-expense-entries'), data.entries, true);
        });
        select.addEventListener('change', () => history.load());
        await window.RawahProductCatalog.init();
        await history.load();
    }

    return { init, expenseForm, syncProducts, isSharedUtility };
})();
