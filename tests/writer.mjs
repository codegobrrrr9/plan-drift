// A separate process that writes one receipt, to test the store lock with real concurrency.
import { createReceipt, sha256 } from '../skills/agent-receipt/scripts/receipt.js';
const n = process.argv[2];
createReceipt({ session: { id: 's' + n, project: 'shop' }, host: { name: 'claude-code' }, subject: { kind: 'plan', sha256: sha256('p' + n), chars: 1, title: 'P' + n }, verdict: 'approve', annotations: [], general: '', reviewer: 'me' });
