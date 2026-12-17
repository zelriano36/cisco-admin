export class AppError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
  }
}

export class TimeoutError extends AppError {
  constructor(message = "Le switch n'a pas répondu à temps") {
    super(message, 504, 'TIMEOUT');
  }
}

export class ValidationError extends AppError {
  constructor(msg = 'Données invalides') { super(msg, 400, 'VALIDATION'); }
}
export class AuthError extends AppError {
  constructor(msg = 'Identifiants invalides') { super(msg, 401, 'AUTH'); }
}


export class ForbiddenError extends AppError {
  constructor(msg = 'Accès refusé') { super(msg, 403, 'FORBIDDEN'); }
}
export class ConflictError extends AppError {
  constructor(msg = 'Existe déjà') { super(msg, 409, 'CONFLICT'); }
}
export class RateLimitError extends AppError {
  constructor(msg = 'Trop de tentatives, réessayez plus tard') { super(msg, 429, 'RATE_LIMIT'); }
}
export class SshError extends AppError {
  constructor(message) {
    super(message, 502, 'SSH_ERROR');
  }
}

export class HostKeyError extends SshError {
  constructor() {
    super('Empreinte de clé hôte différente de celle attendue');
    this.code = 'HOST_KEY';
  }
}

export class IosCommandError extends AppError {
  constructor(command, line) {
    super(`Erreur IOS sur « ${command} » : ${line}`, 502, 'IOS_ERROR');
    this.command = command;
  }
}