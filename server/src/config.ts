import dotenv from 'dotenv';

dotenv.config();

const secret = process.env.JWT_SECRET;

if (!secret) {
    throw new Error(
        'JWT_SECRET is not set. Refusing to start with an insecure default. ' +
        'Set a strong, random JWT_SECRET in the environment (see .env.example).'
    );
}

export const JWT_SECRET: string = secret;
