'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { openArchive } = require('./read-asar.cjs');
const { transform } = require('./patch.cjs');

// Phase 1 exercises a fresh patch. Phase 2 exercises the files actually merged into work.
function openTestBuild() {
    const work = process.env.MAESTRO_F2_TEST_WORK;
    if (work) {
        const root = path.resolve(work);
        return {
            read: relative => fs.readFileSync(path.join(root, relative), 'utf8'),
            membership: require(path.join(root, 'dist/main/group-chat/group-chat-membership.js')),
            close() {},
        };
    }
    const archive = openArchive();
    const output = transform(archive.read);
    return {
        read: relative => output.get(relative) ?? archive.read(relative),
        membership: require('./group-chat-membership.cjs'),
        close: () => archive.close(),
    };
}
module.exports = { openTestBuild };
