const requireAuth = (req, res, next) => {
  if (!req.session.user) {
    req.session.notice = { type: 'error', text: 'Please sign in to continue.' };
    return res.redirect('/login');
  }
  next();
};

export default requireAuth;
