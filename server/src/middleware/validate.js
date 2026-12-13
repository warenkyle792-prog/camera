/** Validate `req.body` against a zod schema; replaces it with the parsed value. */
export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const first = result.error.issues[0];
      return res.status(422).json({
        error: {
          code: 'validation_error',
          message: `${first.path.join('.') || source}: ${first.message}`,
          issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    req[source === 'body' ? 'body' : source] = result.data;
    return next();
  };
}

export function badRequest(message, code = 'bad_request') {
  const err = new Error(message);
  err.status = 400;
  err.code = code;
  return err;
}

export function notFound(message = 'Record not found.') {
  const err = new Error(message);
  err.status = 404;
  err.code = 'not_found';
  return err;
}
