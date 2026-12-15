window.RawahOperatingExpenses = (() => {
    const ui = window.RawahExpenseUI;
    const endpoint = '/api/operating-expenses';
    let history;
    let employeeSelect;
    let categorySelect;
    let employeeWrapper;
    let saveButton;
    let activeEmployees = [];

    function updateCategory() {
        const salary = categorySelect.value === 'salary';
        employeeWrapper.hidden = !salary;
        employeeSelect.required = salary;
        saveButton.disabled = salary && activeEmployees.length === 0;
    }

    async function loadEmployees() {
        const data = await Rawah.api(endpoint + '/employees');
        activeEmployees = data.employees.filter(employee => employee.is_active);
        ui.options(employeeSelect, [
            { value: '', label: 'Select employee' },
            ...activeEmployees.map(employee => ({
                value: String(employee.id), label: employee.full_name
            }))
        ], employeeSelect.value);
        const list = ui.node('expense-employee-list');
        list.replaceChildren();
        if (!data.employees.length) {
            list.append(ui.element('p', 'No employees yet. Add one to record salary.', 'muted'));
        }
        for (const employee of data.employees) {
            const card = ui.element('article', '', 'expense-entry');
            card.append(ui.element('strong', employee.full_name));
            card.append(ui.element('p', employee.is_active ? 'Active' : 'Inactive', 'muted'));
            const button = ui.button(employee.is_active ? 'Deactivate' : 'Reactivate');
            const message = ui.status();
            card.append(button, message);
            button.addEventListener('click', async () => {
                button.disabled = true;
                try {
                    await Rawah.api(endpoint + '/employees/' + employee.id, {
                        method: 'PATCH',
                        body: JSON.stringify({ is_active: !employee.is_active })
                    });
                    await loadEmployees();
                } catch (error) {
                    Rawah.showMessage(message, error.message, true);
                } finally {
                    button.disabled = false;
                }
            });
            list.append(card);
        }
        updateCategory();
    }

    async function init() {
        const form = ui.node('operating-expense-form');
        const category = ui.selection('Expense type', [
            { value: 'salary', label: 'Salary' },
            { value: 'rent', label: 'Rent' },
            { value: 'food', label: 'Food' }
        ]);
        const employee = ui.selection('Employee', []);
        categorySelect = category.input;
        employeeSelect = employee.input;
        employeeWrapper = employee.wrapper;
        form.append(category.wrapper, employee.wrapper);
        const fields = ui.baseFields(form);
        saveButton = ui.button('Save expense', 'submit', 'primary');
        const message = ui.status();
        form.append(saveButton, message);
        categorySelect.addEventListener('change', updateCategory);
        updateCategory();

        history = ui.history('operating-expense', endpoint, () => ({}), data => {
            ui.summary(ui.node('operating-expense-totals'), [
                ['Total recorded expenses', data.totals.total],
                ['Salaries', data.totals.salary],
                ['Rent', data.totals.rent],
                ['Food', data.totals.food]
            ]);
            const salaries = ui.node('expense-salary-totals');
            ui.summary(salaries, data.salaries.map(employee => [employee.full_name, employee.amount]));
            if (!data.salaries.length) {
                salaries.append(ui.element('p', 'No salary payments this month.', 'muted'));
            }
            ui.renderEntries(ui.node('operating-expense-entries'), data.entries, false);
        });
        ui.wireSubmit(form, saveButton, message, () => {
            const body = {
                category: categorySelect.value,
                employee_id: categorySelect.value === 'salary' ? employeeSelect.value : null,
                expense_date: fields.date.input.value,
                amount: fields.amount.input.value,
                remarks: fields.remarks.input.value
            };
            return Rawah.api(endpoint, { method: 'POST', body: JSON.stringify(body) });
        }, async () => {
            fields.amount.input.value = '';
            fields.remarks.input.value = '';
            await history.showDate(fields.date.input.value);
        });

        const employeeForm = ui.node('expense-employee-form');
        const name = ui.node('expense-employee-name');
        const employeeButton = ui.node('expense-employee-save');
        ui.wireSubmit(employeeForm, employeeButton, ui.node('expense-employee-message'),
            () => Rawah.api(endpoint + '/employees', {
                method: 'POST', body: JSON.stringify({ full_name: name.value })
            }), async () => {
                name.value = '';
                await loadEmployees();
            });
        await loadEmployees();
        await history.load();
    }

    return { init };
})();
