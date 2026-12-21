import './alertCoordinator.test.js';
import './audio.test.js';
import './calls.test.js';
import './display.test.js';
import './guard.test.js';
import './history.test.js';
import './messageHistory.test.js';
import './quietHours.test.js';
import './rules.test.js';
import './theme.test.js';

import {runAll} from './harness.js';

print('Running GSConnect Call Alerts unit tests...\n');
runAll();
