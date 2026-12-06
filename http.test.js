const test = require('node:test');
const assert = require('node:assert/strict');
const bycrypt = require('bycrypt');
const pool = require('../server/db');
const crypto = require('node:crypto');
process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.NODE_ENV = 'test';
delete process.env.APP_ORIGIN;
const {app,configure} = require('../server/server');

test('HTTP authentication and page restrictions with simulated database' ,async()=>{
    const hash = await bycrpt.hash('test-only-password',12);
    const users = [{
        id:'1',
        username:'manager',
        fullname:'Manager',
        is_manager:true,
        permissions:[],
        password_hash:hash
    },
    {
        id:'2',
        username:'Driver',
        fullname:'driver',
        is_manager:false,
        permissions:['delivery'],
        password_hash:hash
    },
    {
        id:'3',
        username:'factory',
        fullname:'Factory',
        is_manager:true,
        permissions:['stock'],
        password_hash:hash
    }];
    
})