import { MoneyError } from '@bahi/shared';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { AppError } from './app-error';

const HTTP: Record<number, [string, string?]> = {
  400: ['BAD_REQUEST', "The request couldn't be read."],
  401: ['UNAUTHENTICATED', 'Please sign in again.'],
  403: ['FORBIDDEN', "You don't have access to do this."],
  404: ['NOT_FOUND', 'Not found.'],
  405: ['METHOD_NOT_ALLOWED', 'Method not allowed.'],
  413: ['PAYLOAD_TOO_LARGE', 'Request is too large.'],
};

@Catch()
export class EnvelopeFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost) {
    let status = 500;
    let error: { code: string; message: string; field?: string } = {
      code: 'INTERNAL',
      message: 'Something went wrong.',
    };
    // body-parser errors are plain http-errors carrying a 4xx `status`, not HttpException.
    const s = err instanceof HttpException ? err.getStatus() : (err as { status?: number })?.status;
    if (err instanceof MoneyError) {
      status = 400; error = { code: err.code, message: err.message, field: err.field };
    } else if (err instanceof AppError) {
      status = err.status;
      error = { code: err.code, message: err.message, field: err.field };
    } else if (typeof s === 'number' && s >= 400 && s < 500) {
      status = s;
      const [code, message] = HTTP[s] ?? [`HTTP_${s}`, 'Request failed.'];
      error = { code, message: message! };
    }
    if (status >= 500) console.error(err);
    host.switchToHttp().getResponse().status(status).json({ error });
  }
}
