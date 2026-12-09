import dotenv from 'dotenv';

dotenv.config({ path: './backend/.env' });

export async function getPopularMovies() {
    const response = await fetch(
        `https://api.themoviedb.org/3/movie/popular?api_key=${process.env.TMDB_API_KEY}&language=en-US&page=1`
    );

    if (!response.ok) {
        const errorData = await response.json();
        console.log('TMDB Error:', errorData);
        throw new Error('Failed to fetch movies from TMDB');
    }

    const data = await response.json();

    return data.results;
}