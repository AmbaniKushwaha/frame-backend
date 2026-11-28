import { Router } from 'express';
import requireAuth from '../middleware/requireAuth.js';
import {
  showInbox,
  startConversation,
  showConversation,
  sendMessage,
  markConversationRead,
} from '../controllers/messageController.js';

const router = Router();

router.get('/', requireAuth, showInbox);
router.post('/with/:username', requireAuth, startConversation);
router.get('/:id', requireAuth, showConversation);
router.post('/:id/messages', requireAuth, sendMessage);
router.post('/:id/read', requireAuth, markConversationRead);

export default router;
