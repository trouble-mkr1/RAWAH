require('dotenv').config();
const readline = require('node:readline');
const { Writable } = require('node:stream');
const bcrypt = require('bcrypt');
const pool = require('../db');
const { normalizeName, normalizeUsername, validUsername, validPassword } = require('../validation');
let muted = false;
const output = new Writable({
    write(chunk, encoding, callback) {
        if (!muted) {
            process.stdout.write(chunk, encoding);
        }
        callback();
    }
});
const rl = readline.createInterface({
    input: process.stdin,
    output,
    terminal: process.stdin.isTTY
});

function ask(prompt) {
    return new Promise(resolve => rl.question(prompt, resolve));
}

async function secret(prompt) {
    process.stdout.write(prompt);
    muted = true;
    const value = await ask('');
    muted = false;
    process.stdout.write('\n');
    return value;
}

async function main() {
    try {
        if (!process.stdin.isTTY) {
            throw new Error('Run this command in an interactive terminal.');
        }
        if ((await pool.query('SELECT 1 FROM users WHERE is_manager')).rowCount) {
            throw new Error('A manager already exists. This script only creates the initial account.');
        }
        const fullName = normalizeName(await ask('Your full name: '));
        const username = normalizeUsername(await ask('Manager username: '));
        const password = await secret('Password (hidden, at least 12 characters): ');
        const confirm = await secret('Confirm password: ');
        if (
            !fullName || fullName.length > 100 ||
            !validUsername(username) || !validPassword(password) ||
            password !== confirm
        ) {
            throw new Error('Invalid name, username or password; or passwords do not match.');
        }
        const hash = await bcrypt.hash(password, 12);
        await pool.query(
            'INSERT INTO users(full_name,username,password_hash,is_manager) ' +
            'VALUES($1,$2,$3,TRUE)',
            [fullName, username, hash]
        );
        console.log('Manager created. Start the server and log in.');
    } catch (error) {
        console.error('Manager setup failed:', error.message);
        process.exitCode = 1;
    } finally {
        rl.close();
        await pool.end();
    }
}
main();
