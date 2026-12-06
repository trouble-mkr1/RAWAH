window.RawahUsers = {
    permissionChoices(container, selected = []) {
        container.replaceChildren();
        for (const permission of Rawah.context.permissions) {
            const label = document.createElement('label');
            label.className = 'check';
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.name = 'permission';
            input.value = permission.key;
            input.checked = selected.includes(permission.key);
            label.append(input, document.createTextNode(permission.label));
            container.append(label);
        }
    },
    selected(container) {
        return [...container.querySelectorAll('input[name=permission]:checked')].map(input => input.value);
    },
    async init() {
        const form = document.getElementById('create-user');
        const choices = document.getElementById('permission-choices');
        const message = document.getElementById('create-message');
        this.permissionChoices(choices);
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            const button = form.querySelector('button');
            button.disabled = true;
            try {
                if (form.elements.password.value !== document.getElementById('confirm-password').value) {
                    throw new Error('Passwords do not match.');
                }
                const permissions = this.selected(choices);
                if (!permissions.length) {
                    throw new Error('Select at least one permission.');
                }
                await Rawah.api('/api/users', {
                    method: 'POST',
                    body: JSON.stringify({
                        full_name: form.elements.full_name.value,
                        username: form.elements.username.value,
                        password: form.elements.password.value,
                        permissions
                    })
                });
                form.reset();
                this.permissionChoices(choices);
                Rawah.showMessage(message, 'User created. Share the credentials privately.');
                await this.load();
            } catch (error) {
                Rawah.showMessage(message, error.message, true);
            } finally {
                button.disabled = false;
            }
        });
        await this.load();
    },
    async load() {
        const list = document.getElementById('user-list');
        const message = document.getElementById('list-message');
        try {
            const users = await Rawah.api('/api/users');
            list.replaceChildren();
            Rawah.showMessage(message, '');
            for (const user of users) {
                const card = document.createElement('article');
                card.className = 'user-card';
                const name = document.createElement('h3');
                name.textContent = user.full_name;
                const username = document.createElement('p');
                username.className = 'muted';
                username.textContent = '@' + user.username;
                const status = document.createElement('p');
                status.className = 'user-status' + (user.is_active ? '' : ' inactive');
                status.textContent = user.is_manager ? 'Manager · Full access' : user.is_active ? 'Active' : 'Inactive';
                card.append(name, username, status);
                if (!user.is_manager) {
                    const details = document.createElement('details');
                    const summary = document.createElement('summary');
                    summary.textContent = 'Edit permissions';
                    details.append(summary);
                    const form = document.createElement('form');
                    const choices = document.createElement('div');
                    this.permissionChoices(choices, user.permissions);
                    const activeLabel = document.createElement('label');
                    activeLabel.className = 'check';
                    const active = document.createElement('input');
                    active.type = 'checkbox';
                    active.checked = user.is_active;
                    activeLabel.append(active, document.createTextNode('Account active'));
                    const button = document.createElement('button');
                    button.type = 'submit';
                    button.className = 'secondary';
                    button.textContent = 'Save changes';
                    const feedback = document.createElement('p');
                    feedback.hidden = true;
                    feedback.setAttribute('role', 'status');
                    form.append(choices, activeLabel, button, feedback);
                    details.append(form);
                    card.append(details);
                    form.addEventListener('submit', async (event) => {
                        event.preventDefault();
                        button.disabled = true;
                        try {
                            const permissions = this.selected(choices);
                            if (!permissions.length) {
                                throw new Error('Select at least one permission.');
                            }
                            await Rawah.api('/api/users/' + encodeURIComponent(user.id), {
                                method: 'PATCH',
                                body: JSON.stringify({
                                    permissions,
                                    is_active: active.checked
                                })
                            });
                            await this.load();
                            Rawah.showMessage(message, 'Permissions updated.');
                        } catch (error) {
                            Rawah.showMessage(feedback, error.message, true);
                        } finally {
                            button.disabled = false;
                        }
                    });
                }
                list.append(card);
            }
        } catch (error) {
            Rawah.showMessage(message, error.message, true);
        }
    }
};
