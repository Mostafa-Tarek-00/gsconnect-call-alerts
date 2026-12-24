import './alertCoordinator.test.js';
import './audio.test.js';
import './callCoordinator.test.js';
import './calls.test.js';
import './display.test.js';
import './guard.test.js';
import './history.test.js';
import './messageHistory.test.js';
import './phoneTracker.test.js';
import './quietHours.test.js';
import './ringSession.test.js';
import './rules.test.js';
import './silence.test.js';
import './storage.test.js';
import './theme.test.js';

import {runAll} from './harness.js';

print('Running GSConnect Call Alerts unit tests...\n');
runAll();
