const { KEYS, hasPermission } = require('./permissions');

// Only the manager and full-access partners can record work for another agent.
// A user with only selected permissions must record their own deliveries.

function canAssignAgent(user) {
    return Boolean(user && KEYS.every(key => hasPermission(user, key)));
}

function canRecordFor(user, agentId) {
    return hasPermission(user, 'delivery') && (String(user.id === agentId || canAssignAgent(user)));
}

module.exports = {
    canAssignAgent,
    canRecordFor
};