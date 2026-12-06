const form = document.getElementById('login-form');
const password = document.getElementById('password');
const message = document.getElementById('message');
document.getElementById('show-password').addEventListener('change', event => {
    password.type = event.target.checked ? 'text' : 'password';
});
form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    message.hidden = true;
    try {
        const response = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: form.elements.username.value,
                password: password.value
            })
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || 'Login failed.');
        }
        location.replace(result.redirect);
    } catch (error) {
        message.textContent = error.message;
        message.className = 'message error';
        message.hidden = false;
    } finally {
        button.disabled = false;
    }
});
