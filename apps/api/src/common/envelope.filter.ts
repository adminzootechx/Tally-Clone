import { ArgumentsHost, Catch, ExceptionFilter, HttpException, NotFoundException } from '@nestjs/common';
import { AppError } from './app-error';

@Catch()
export class EnvelopeFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost) {
    let status = 500;
    let error: { code: string; message: string; field?: string } = {
      code: 'INTERNAL',
      message: 'Something went wrong.',
    };
    if (err instanceof AppError) {
      status = err.status;
      error = { code: err.code, message: err.message, field: err.field };
    } else if (err instanceof NotFoundException) {
      status = 404;
      error = { code: 'NOT_FOUND', message: 'Not found.' };
    } else if (!(err instanceof HttpException)) {
      console.error(err);
    }
    host.switchToHttp().getResponse().status(status).json({ error });
  }
}
