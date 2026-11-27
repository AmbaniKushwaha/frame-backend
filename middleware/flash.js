const flash = (req, res, next) => {
  req.flash = (type, text) => {
    req.session.notice = { type, text };
  };
  next();
};

export default flash;
