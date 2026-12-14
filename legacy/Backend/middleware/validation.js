const Joi = require('joi');

module.exports = {
  validateBody: (schema) => {
    return (req, res, next) => {
      const { error } = schema.validate(req.body, { abortEarly: false });
      
      if (error) {
        const errors = error.details.map(detail => detail.message);
        return res.status(400).json({ 
          error: 'Validation failed', 
          details: errors 
        });
      }
      
      next();
    };
  },

  validateQuery: (schema) => {
    return (req, res, next) => {
      const { error } = schema.validate(req.query, { abortEarly: false });
      
      if (error) {
        const errors = error.details.map(detail => detail.message);
        return res.status(400).json({ 
          error: 'Validation failed', 
          details: errors 
        });
      }
      
      next();
    };
  },

  schemas: {
    user: Joi.object({
      username: Joi.string().min(3).max(30).required(),
      email: Joi.string().email().required(),
      password: Joi.string().min(6).required(),
    }),

    task: Joi.object({
      title: Joi.string().min(1).max(200).required(),
      description: Joi.string().max(1000),
      status: Joi.string().valid('pending', 'in_progress', 'completed').default('pending'),
    }),

    agent: Joi.object({
      name: Joi.string().min(1).max(100).required(),
      type: Joi.string().valid('dex', 'ivy', 'milo', 'nora', 'max', 'zara').required(),
      config: Joi.object(),
    }),

    message: Joi.object({
      content: Joi.string().min(1).max(5000).required(),
      userId: Joi.string(),
      agentId: Joi.string(),
    }),
  },
};
